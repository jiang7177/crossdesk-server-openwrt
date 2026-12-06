#!/bin/sh
# Import a CA certificate bundle from a zip archive.
#
# Usage: import-cert-zip.sh <archive.zip>
#
# The archive may contain any mix of .crt / .pem / .cer / .key files (nested
# directories are fine). The leaf certificate is detected by matching its public
# key against the private key, and the intermediate chain is rebuilt by
# following issuer/subject links, so a wrongly ordered or partial chain in the
# archive does not matter.

set -e

ZIP=${1:-}
[ -n "$ZIP" ] || { echo "usage: import-cert-zip.sh <archive.zip>" >&2; exit 64; }
[ -f "$ZIP" ] || { echo "not found: $ZIP" >&2; exit 66; }

command -v unzip >/dev/null 2>&1 || {
	echo "unzip is required: opkg install unzip" >&2
	exit 69
}
command -v openssl >/dev/null 2>&1 || { echo "openssl is required: opkg install openssl-util" >&2; exit 69; }

WORK=$(mktemp -d /tmp/crossdesk-cert.XXXXXX)
trap 'rm -rf "$WORK"' EXIT INT TERM

mkdir -p "$WORK/raw" "$WORK/certs"
if ! unzip -q -o "$ZIP" -d "$WORK/raw" 2>/dev/null; then
	echo "unable to extract $ZIP" >&2
	exit 65
fi

# ---- split every archive member into individual PEM certificates -----------

n=0
find "$WORK/raw" -type f \( -name '*.crt' -o -name '*.pem' -o -name '*.cer' \) > "$WORK/certs.list" 2>/dev/null || true
while IFS= read -r src; do
	[ -n "$src" ] || continue
	n=$((n + 1))
	awk -v dir="$WORK/certs" -v tag="$n" '
		/-----BEGIN CERTIFICATE-----/ {
			idx++
			file = sprintf("%s/%03d-%02d.pem", dir, tag, idx)
			writing = 1
		}
		writing { print > file }
		/-----END CERTIFICATE-----/ { if (writing) { close(file); writing = 0 } }
	' "$src"
	basename "$src" > "$WORK/certs/$(printf '%03d' "$n").name"
done < "$WORK/certs.list"

set -- "$WORK"/certs/*.pem
[ -e "$1" ] || { echo "no certificate found in the archive" >&2; exit 65; }

# ---- private key -----------------------------------------------------------

KEY=""
key_pub=""
find "$WORK/raw" -type f -name '*.key' > "$WORK/keys.list" 2>/dev/null || true
while IFS= read -r k; do
	[ -n "$k" ] || continue
	[ -z "$KEY" ] || continue
	if openssl pkey -in "$k" -noout -passin pass: </dev/null >/dev/null 2>&1; then
		KEY=$k
		key_pub=$(openssl pkey -in "$k" -pubout -passin pass: </dev/null 2>/dev/null)
	fi
done < "$WORK/keys.list"

if [ -z "$KEY" ]; then
	echo "no usable private key (.key, without passphrase) in the archive" >&2
	exit 65
fi

# ---- leaf certificate ------------------------------------------------------

LEAF=""
for c in "$@"; do
	openssl x509 -in "$c" -noout >/dev/null 2>&1 || continue
	if [ "$(openssl x509 -in "$c" -noout -pubkey 2>/dev/null)" = "$key_pub" ]; then
		LEAF=$c
		break
	fi
done

[ -n "$LEAF" ] || { echo "no certificate in the archive matches the private key" >&2; exit 65; }

# ---- rebuild the chain: leaf -> issuer -> ... -> root ----------------------

CHAIN_FILE="$WORK/chain.pem"
: > "$CHAIN_FILE"

cur=$LEAF
seen="$LEAF"
depth=0
root=""
while [ $depth -lt 8 ]; do
	issuer=$(openssl x509 -in "$cur" -noout -issuer 2>/dev/null | sed 's/^issuer=//')
	subject=$(openssl x509 -in "$cur" -noout -subject 2>/dev/null | sed 's/^subject=//')

	if [ "$issuer" = "$subject" ]; then
		root=$cur
		break
	fi

	next=""
	for c in "$@"; do
		case " $seen " in
			*" $c "*) continue ;;
		esac
		cand=$(openssl x509 -in "$c" -noout -subject 2>/dev/null | sed 's/^subject=//')
		if [ "$cand" = "$issuer" ]; then
			next=$c
			break
		fi
	done

	[ -n "$next" ] || break

	# intermediates only; a self signed issuer is the root and is not shipped
	next_issuer=$(openssl x509 -in "$next" -noout -issuer 2>/dev/null | sed 's/^issuer=//')
	next_subject=$(openssl x509 -in "$next" -noout -subject 2>/dev/null | sed 's/^subject=//')
	if [ "$next_issuer" != "$next_subject" ]; then
		cat "$next" >> "$CHAIN_FILE"
	fi

	seen="$seen $next"
	cur=$next
	depth=$((depth + 1))
done

chain_count=0
[ -s "$CHAIN_FILE" ] && chain_count=$(grep -c 'BEGIN CERTIFICATE' "$CHAIN_FILE")

leaf_tag=$(basename "$LEAF" | cut -d- -f1)
leaf_name=$(cat "$WORK/certs/$leaf_tag.name" 2>/dev/null || basename "$LEAF")
root_name=""
[ -n "$root" ] && { root_tag=$(basename "$root" | cut -d- -f1); root_name=$(cat "$WORK/certs/$root_tag.name" 2>/dev/null || basename "$root"); }

echo "archive: $ZIP"
echo "leaf:    ${leaf_name:-$LEAF} $(openssl x509 -in "$LEAF" -noout -subject 2>/dev/null | sed 's/^subject=//')"
echo "key:     $(basename "$KEY")"
echo "chain:   ${chain_count} intermediate certificate(s)"
if [ -n "$root" ]; then
	echo "root:    ${root_name} (not installed, clients already trust it)"
else
	echo "warning: the archive does not contain a self signed root; if clients do not"
	echo "         already trust the issuer, verification will still fail" >&2
fi

echo "SAN:     $(openssl x509 -in "$LEAF" -noout -ext subjectAltName 2>/dev/null | tail -n +2 | tr -d ' ')"

# ---- hand over to the generic installer ------------------------------------

if [ -s "$CHAIN_FILE" ]; then
	/usr/libexec/crossdesk-server/install-cert.sh --cert "$LEAF" --key "$KEY" --chain "$CHAIN_FILE"
else
	/usr/libexec/crossdesk-server/install-cert.sh --cert "$LEAF" --key "$KEY"
fi
rc=$?

[ "$rc" = 0 ] && rm -f "$ZIP"
exit "$rc"
