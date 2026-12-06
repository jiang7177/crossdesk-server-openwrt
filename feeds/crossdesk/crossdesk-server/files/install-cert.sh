#!/bin/sh
# Install a CA-signed certificate for CrossDesk Server.
#
# The server only reads these two fixed paths:
#   <data_dir>/lib/certs/api.crossdesk.cn_bundle.crt   leaf + intermediate chain
#   <data_dir>/lib/certs/api.crossdesk.cn.key          private key, no passphrase
#
# Usage:
#   install-cert.sh --cert my.crt --key my.key [--chain chain.crt]
#   install-cert.sh my.crt my.key [chain.crt]
#
# --cert and --chain may each contain several PEM certificates. The bundle is
# rebuilt from scratch: the first certificate of --cert is the leaf, the chain
# is reconstructed by following issuer links, duplicates are dropped and any
# self-signed root is removed. Never include the root certificate explicitly.

set -e

usage() {
	echo "usage: install-cert.sh --cert <crt|fullchain> --key <key> [--chain <intermediates>]" >&2
	echo "       install-cert.sh <crt|fullchain> <key> [intermediates]" >&2
	exit 64
}

CERT=""
KEY=""
CHAIN=""

while [ $# -gt 0 ]; do
	case "$1" in
		--cert)  CERT=$2;  shift 2 ;;
		--key)   KEY=$2;   shift 2 ;;
		--chain) CHAIN=$2; shift 2 ;;
		-h|--help) usage ;;
		-*) usage ;;
		*) break ;;
	esac
done

[ -n "$CERT" ] || CERT=${1:-}
[ -n "$KEY" ]  || KEY=${2:-}
[ -n "$CHAIN" ] || CHAIN=${3:-}

[ -n "$CERT" ] && [ -n "$KEY" ] || usage
[ -f "$CERT" ] && [ -f "$KEY" ] || { echo "file not found" >&2; exit 66; }
[ -z "$CHAIN" ] || [ -f "$CHAIN" ] || { echo "chain not found: $CHAIN" >&2; exit 66; }

command -v openssl >/dev/null 2>&1 || { echo "openssl not found" >&2; exit 69; }

. /lib/functions.sh
config_load crossdesk-server
config_get data_dir main data_dir /etc/crossdesk
config_get external_ip main external_ip ""
data_dir=${data_dir%/}
DIR="$data_dir/lib/certs"

# ---- validate -------------------------------------------------------------

if ! openssl x509 -in "$CERT" -noout >/dev/null 2>&1; then
	echo "not a PEM certificate: $CERT" >&2
	exit 65
fi

if ! openssl pkey -in "$KEY" -noout -passin pass: </dev/null >/dev/null 2>&1; then
	echo "cannot read the private key (is it passphrase protected?): $KEY" >&2
	echo "remove the passphrase with: openssl pkey -in $KEY -out clear.key" >&2
	exit 65
fi

cert_pub=$(openssl x509 -in "$CERT" -noout -pubkey 2>/dev/null)
key_pub=$(openssl pkey -in "$KEY" -pubout -passin pass: </dev/null 2>/dev/null)
if [ "$cert_pub" != "$key_pub" ]; then
	echo "certificate and private key do not match" >&2
	exit 65
fi

# ---- rebuild a clean leaf + chain bundle ----------------------------------

WORK=$(mktemp -d "${TMPDIR:-/tmp}/crossdesk-install.XXXXXX")
trap 'rm -rf "$WORK"' EXIT INT TERM
mkdir -p "$WORK/leaf" "$WORK/cand"

# split the first certificate of --cert: that is the leaf
awk -v dir="$WORK/leaf" '
	/-----BEGIN CERTIFICATE-----/ { n++; f = sprintf("%s/%02d.pem", dir, n); w = 1 }
	w { print > f }
	/-----END CERTIFICATE-----/ { if (w) { close(f); w = 0 } }
' "$CERT"
LEAF=$(ls "$WORK/leaf"/*.pem 2>/dev/null | head -n 1)

# every other certificate from --cert and all of --chain are candidates
n=0
for src in "$CERT" "$CHAIN"; do
	[ -n "$src" ] || continue
	n=$((n + 1))
	awk -v dir="$WORK/cand" -v tag="$n" '
		/-----BEGIN CERTIFICATE-----/ { i++; f = sprintf("%s/%02d-%02d.pem", dir, tag, i); w = 1 }
		w { print > f }
		/-----END CERTIFICATE-----/ { if (w) { close(f); w = 0 } }
	' "$src"
done

# drop the copy of the leaf and duplicated certificates from the candidates
leaf_fp=$(openssl x509 -in "$LEAF" -noout -fingerprint -sha256 2>/dev/null)
for c in "$WORK"/cand/*.pem; do
	[ -f "$c" ] || continue
	fp=$(openssl x509 -in "$c" -noout -fingerprint -sha256 2>/dev/null) || { rm -f "$c"; continue; }
	if [ "$fp" = "$leaf_fp" ]; then
		rm -f "$c"
		continue
	fi
	for seen in $WORK/cand/*.pem; do
		[ "$seen" = "$c" ] && break
		[ -f "$seen" ] || continue
		[ "$(openssl x509 -in "$seen" -noout -fingerprint -sha256 2>/dev/null)" = "$fp" ] && { rm -f "$c"; break; }
	done
done

BUNDLE="$WORK/bundle.pem"
cat "$LEAF" > "$BUNDLE"

cur=$LEAF
used=" "
depth=0
root=""
while [ $depth -lt 6 ]; do
	issuer=$(openssl x509 -in "$cur" -noout -issuer 2>/dev/null | sed 's/^issuer=//')
	subject=$(openssl x509 -in "$cur" -noout -subject 2>/dev/null | sed 's/^subject=//')

	if [ "$issuer" = "$subject" ]; then
		root=$cur
		break
	fi

	next=""
	for c in "$WORK"/cand/*.pem; do
		[ -f "$c" ] || continue
		case "$used" in *" $c "*) continue ;; esac
		cand=$(openssl x509 -in "$c" -noout -subject 2>/dev/null | sed 's/^subject=//')
		[ "$cand" = "$issuer" ] || continue
		next=$c
		break
	done

	[ -n "$next" ] || break

	# a self signed issuer is the root: clients already have it, do not ship it
	next_issuer=$(openssl x509 -in "$next" -noout -issuer 2>/dev/null | sed 's/^issuer=//')
	next_subject=$(openssl x509 -in "$next" -noout -subject 2>/dev/null | sed 's/^subject=//')
	if [ "$next_issuer" = "$next_subject" ]; then
		root=$next
		break
	fi

	cat "$next" >> "$BUNDLE"
	used="$used $next "
	cur=$next
	depth=$((depth + 1))
done

chain_count=$(( $(grep -c 'BEGIN CERTIFICATE' "$BUNDLE") - 1 ))

names=$(openssl x509 -in "$LEAF" -noout -ext subjectAltName 2>/dev/null | tail -n +2 | tr -d ' ')
if [ -z "$names" ]; then
	echo "warning: the certificate has no subjectAltName, most clients will reject it" >&2
fi

if [ -n "$external_ip" ]; then
	case "$names" in
		*"$external_ip"*) ;;
		*) echo "warning: external_ip '$external_ip' is not in the certificate SAN:" >&2
		   echo "         $names" >&2
		   echo "         clients using that address will fail hostname verification" >&2 ;;
	esac
fi

if [ "$chain_count" -eq 0 ]; then
	echo "warning: no intermediate certificate found, clients may fail with" >&2
	echo "         'unable to get local issuer certificate'" >&2
fi

# ---- install --------------------------------------------------------------

mkdir -p "$DIR"
cat "$BUNDLE" > "$DIR/api.crossdesk.cn_bundle.crt"
cat "$KEY" > "$DIR/api.crossdesk.cn.key"
chmod 644 "$DIR/api.crossdesk.cn_bundle.crt"
chmod 600 "$DIR/api.crossdesk.cn.key"

# An externally managed certificate must not be replaced by the self-signed
# logic on the next start.
uci -q set crossdesk-server.main.auto_cert='0'
uci -q commit crossdesk-server

# Forget the self-signed SAN marker so switching back later regenerates cleanly.
rm -f "$DIR/.san"

echo "installed:"
openssl x509 -in "$DIR/api.crossdesk.cn_bundle.crt" -noout -subject -issuer -dates 2>/dev/null
echo "chain certificates: $(grep -c 'BEGIN CERTIFICATE' "$DIR/api.crossdesk.cn_bundle.crt")"
echo "intermediates:      $chain_count"
[ -n "$root" ] && echo "root:               (found, not shipped)"
echo "SAN:                $names"
echo "auto_cert:          $(uci -q get crossdesk-server.main.auto_cert)"

/etc/init.d/crossdesk-server restart >/dev/null 2>&1 || true
sleep 2
echo "service: $(pgrep -f crossdesk_server >/dev/null 2>&1 && echo running || echo stopped)"
