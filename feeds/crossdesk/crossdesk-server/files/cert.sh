#!/bin/sh
# LuCI helper: return the CrossDesk Server root CA certificate (PEM).

. /lib/functions.sh

config_load crossdesk-server
config_get data_dir main data_dir /etc/crossdesk

cert="$data_dir/lib/certs/api.crossdesk.cn_root.crt"
[ -s "$cert" ] || cert=/var/lib/crossdesk/certs/api.crossdesk.cn_root.crt

if [ -s "$cert" ]; then
	cat "$cert"
	exit 0
fi

echo "root certificate not found, start the service once so it gets generated" >&2
exit 1
