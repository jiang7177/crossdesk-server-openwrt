#!/bin/sh
# LuCI helper: print the CrossDesk Server runtime state as one JSON object.

. /lib/functions.sh

BIN=/usr/sbin/crossdesk_server
CERT_DIR=/var/lib/crossdesk/certs
VERSION_FILE=/usr/libexec/crossdesk-server/version

config_load crossdesk-server

config_get port main port 9099
config_get external_ip main external_ip ""
config_get admin_username main admin_username ""

enabled=false
config_get_bool _enabled main enabled 0
[ "$_enabled" = 1 ] && enabled=true

boot=false
ls /etc/rc.d/S*crossdesk-server >/dev/null 2>&1 && boot=true

# The binary is normally exec'd directly (comm "crossdesk_serve"), but when it
# runs through a glibc loader wrapper on musl systems the comm name belongs to
# the loader, so fall back to matching the command line.
running=false
pid=""
for dir in /proc/[0-9]*; do
	[ -r "$dir/comm" ] || continue

	comm=$(cat "$dir/comm" 2>/dev/null)
	case "$comm" in
		crossdesk_serv*) pid=${dir#/proc/}; continue ;;
	esac

	[ -r "$dir/cmdline" ] || continue
	cmd=$(tr '\000' ' ' < "$dir/cmdline" 2>/dev/null)
	case "$cmd" in
		*crossdesk_server*) pid=${dir#/proc/} ;;
	esac
done
[ -n "$pid" ] && running=true

certs=false
if [ -s "$CERT_DIR/api.crossdesk.cn_bundle.crt" ] &&
   [ -s "$CERT_DIR/api.crossdesk.cn.key" ]; then
	certs=true
fi

admin=false
[ -n "$admin_username" ] && admin=true

version=$(cat "$VERSION_FILE" 2>/dev/null)

config_get turn_port main turn_port 3478
config_get admin_port main admin_port ""
[ -n "$admin_port" ] || admin_port="$port"

coturn_installed=false
if [ -x /usr/bin/turnserver ] && [ -x /etc/init.d/turnserver ]; then
	coturn_installed=true
fi

coturn_running=false
pgrep -f turnserver >/dev/null 2>&1 && coturn_running=true

coturn_listening=false
if netstat -lnup 2>/dev/null | grep -q ":$turn_port "; then
	coturn_listening=true
fi

stats=null
if [ "$running" = true ]; then
	body=""
	if command -v uclient-fetch >/dev/null 2>&1; then
		body=$(uclient-fetch -q -O - --no-check-certificate "https://127.0.0.1:$port/stats" 2>/dev/null)
	elif command -v wget >/dev/null 2>&1; then
		body=$(wget -q -O - --no-check-certificate "https://127.0.0.1:$port/stats" 2>/dev/null)
	elif command -v curl >/dev/null 2>&1; then
		body=$(curl -sk --max-time 3 "https://127.0.0.1:$port/stats" 2>/dev/null)
	fi
	case "$body" in
		\{*) stats=$body ;;
	esac
fi

printf '{"enabled":%s,"boot":%s,"running":%s,"pid":%s,"port":%s,"admin_port":%s,"certs":%s,"admin":%s,"address":"%s","version":"%s","coturn":{"installed":%s,"running":%s,"port":%s,"listening":%s},"stats":%s}\n' \
	"$enabled" "$boot" "$running" "${pid:-null}" "$port" "$admin_port" "$certs" "$admin" "$external_ip" "$version" \
	"$coturn_installed" "$coturn_running" "$turn_port" "$coturn_listening" "$stats"
