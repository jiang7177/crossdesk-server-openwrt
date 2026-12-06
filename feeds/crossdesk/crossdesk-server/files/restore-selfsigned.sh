#!/bin/sh
# Switch back to the self-signed certificate managed by the init script.

set -e

. /lib/functions.sh
config_load crossdesk-server
config_get data_dir main data_dir /etc/crossdesk
data_dir=${data_dir%/}
DIR="$data_dir/lib/certs"

uci -q set crossdesk-server.main.auto_cert='1'
uci -q commit crossdesk-server

rm -f "$DIR/api.crossdesk.cn_bundle.crt" \
      "$DIR/api.crossdesk.cn.key" \
      "$DIR/.san"

/etc/init.d/crossdesk-server restart >/dev/null 2>&1
sleep 2

echo "auto_cert: $(uci -q get crossdesk-server.main.auto_cert)"
if [ -s "$DIR/api.crossdesk.cn_root.crt" ]; then
	echo "root CA: $(openssl x509 -in "$DIR/api.crossdesk.cn_root.crt" -noout -subject 2>/dev/null)"
fi
if [ -s "$DIR/api.crossdesk.cn_bundle.crt" ]; then
	openssl x509 -in "$DIR/api.crossdesk.cn_bundle.crt" -noout -subject -dates 2>/dev/null
fi
echo "service: $(pgrep -f crossdesk_server >/dev/null 2>&1 && echo running || echo stopped)"
