#!/bin/sh
# Generate the TLS material expected by CrossDesk Server.
#
# Usage: gen-certs.sh [--reuse-ca] <certs-dir> <common-name> [alternative-name ...]
#
# Produces, inside <certs-dir>:
#   api.crossdesk.cn_root.crt    self-signed root CA, import it on every client
#   api.crossdesk.cn_bundle.crt  server certificate chain (leaf + root)
#   api.crossdesk.cn.key         server private key
#   root-ca.key                  root CA private key, keep it private
#
# With --reuse-ca an existing root CA is kept and only the server certificate is
# re-signed. That keeps the client trust anchor stable when the address changes.
#
# The file names are fixed by the upstream server binary.

set -e

REUSE_CA=0
if [ "$1" = "--reuse-ca" ]; then
	REUSE_CA=1
	shift
fi

DIR=${1:-}
CN=${2:-crossdesk-server}

if [ -z "$DIR" ]; then
	echo "usage: gen-certs.sh [--reuse-ca] <certs-dir> <common-name> [alternative-name ...]" >&2
	exit 64
fi

if ! command -v openssl >/dev/null 2>&1; then
	echo "openssl not found, install the openssl-util package" >&2
	exit 69
fi

shift 2 2>/dev/null || true

mkdir -p "$DIR"

TMP=$(mktemp -d "${TMPDIR:-/tmp}/crossdesk-certs.XXXXXX")
trap 'rm -rf "$TMP"' EXIT INT TERM

san=""
for name in "$@"; do
	[ -n "$name" ] || continue
	case "$name" in
		*:*) san="$san,IP:$name" ;;
		[0-9]*.[0-9]*.[0-9]*.[0-9]*) san="$san,IP:$name" ;;
		*) san="$san,DNS:$name" ;;
	esac
done
san=${san#,}
[ -n "$san" ] || san="IP:127.0.0.1,DNS:localhost"

cat > "$TMP/openssl.cnf" <<EOF
[ req ]
distinguished_name = req_dn
prompt = no
string_mask = utf8only

[ req_dn ]

[ v3_ca ]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash

[ v3_server ]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid,issuer
subjectAltName = $san
EOF

umask 077

if [ "$REUSE_CA" = 1 ] &&
   [ -s "$DIR/api.crossdesk.cn_root.crt" ] &&
   [ -s "$DIR/root-ca.key" ]; then
	CA_CRT="$DIR/api.crossdesk.cn_root.crt"
	CA_KEY="$DIR/root-ca.key"
	echo "reusing existing root CA at $CA_CRT"
else
	# Root CA (10 years)
	openssl genrsa -out "$TMP/root-ca.key" 2048 2>/dev/null
	openssl req -x509 -new -key "$TMP/root-ca.key" -sha256 -days 3650 \
		-config "$TMP/openssl.cnf" -extensions v3_ca \
		-subj "/CN=$CN Root CA/O=CrossDesk" \
		-out "$DIR/api.crossdesk.cn_root.crt"
	CA_CRT="$DIR/api.crossdesk.cn_root.crt"
	CA_KEY="$TMP/root-ca.key"
fi

# Server key + certificate (825 days, iOS rejects longer lived leaf certs)
openssl genrsa -out "$TMP/server.key" 2048 2>/dev/null
openssl req -new -key "$TMP/server.key" -config "$TMP/openssl.cnf" \
	-subj "/CN=$CN/O=CrossDesk" -out "$TMP/server.csr"

openssl x509 -req -in "$TMP/server.csr" \
	-CA "$CA_CRT" -CAkey "$CA_KEY" \
	-CAcreateserial -CAserial "$DIR/root-ca.srl" \
	-days 825 -sha256 -extfile "$TMP/openssl.cnf" -extensions v3_server \
	-out "$TMP/server.crt" 2>/dev/null

cat "$TMP/server.crt" "$CA_CRT" > "$DIR/api.crossdesk.cn_bundle.crt"
mv "$TMP/server.key" "$DIR/api.crossdesk.cn.key"
[ -f "$TMP/root-ca.key" ] && mv "$TMP/root-ca.key" "$DIR/root-ca.key"

chmod 600 "$DIR/api.crossdesk.cn.key" "$DIR/root-ca.key"
chmod 644 "$DIR/api.crossdesk.cn_root.crt" "$DIR/api.crossdesk.cn_bundle.crt"

echo "certificate written to $DIR for $CN ($san)"
