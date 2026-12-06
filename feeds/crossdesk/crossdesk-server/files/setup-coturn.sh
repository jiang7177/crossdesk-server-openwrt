#!/bin/sh
# Configure coturn from the CrossDesk Server settings and (re)start it.
#
# Usage: setup-coturn.sh [--check]
#
#   --check   only report whether coturn is installed/running, change nothing
#
# It rewrites the marked block in /etc/turnserver.conf, sets
# turnserver.general.enabled=1, enables the service at boot and restarts it.

set -e

. /lib/functions.sh
. /lib/functions/network.sh

state_installed() {
	[ -x /usr/bin/turnserver ] && [ -x /etc/init.d/turnserver ]
}

state_running() {
	pgrep -f turnserver >/dev/null 2>&1
}

config_load crossdesk-server

config_get port     main turn_port             3478
config_get min_port main turn_min_port         50000
config_get max_port main turn_max_port         60000
config_get secret   main auth_secret           ""
config_get ext_ip   main external_ip           ""
config_get int_ip   main internal_ip           ""
config_get turn_ip  main turn_external_ip      ""
config_get data_dir main data_dir              /etc/crossdesk

data_dir=${data_dir%/}

if [ "$1" = "--check" ]; then
	state_installed && echo "installed: yes" || echo "installed: no"
	state_running   && echo "running: yes"   || echo "running: no"
	exit 0
fi

# ---- prerequisites --------------------------------------------------------

if ! state_installed; then
	echo "coturn is not installed." >&2
	echo "install it with: opkg update && opkg install coturn" >&2
	exit 69
fi

if [ -z "$secret" ]; then
	echo "the TURN shared secret is empty, set one on the CrossDesk page first" >&2
	exit 65
fi

if [ -z "$int_ip" ]; then
	network_get_ipaddr int_ip lan 2>/dev/null
fi
if [ -z "$int_ip" ]; then
	echo "no local address configured and none detected on the lan interface" >&2
	exit 65
fi

# ---- public address used by coturn ---------------------------------------

pub_ip="$turn_ip"

if [ -z "$pub_ip" ]; then
	case "$ext_ip" in
		[0-9]*.[0-9]*.[0-9]*.[0-9]*) pub_ip="$ext_ip" ;;
	esac
fi

if [ -z "$pub_ip" ] && [ -n "$ext_ip" ]; then
	pub_ip=$(nslookup "$ext_ip" 2>/dev/null |
		awk '/^Name:/{seen=1} seen && /^Address: /{print $2; exit}')
	if [ -z "$pub_ip" ]; then
		pub_ip=$(nslookup "$ext_ip" 2>/dev/null | awk '/^Address: /{last=$2} END{print last}')
	fi
fi

# ---- write the configuration block ---------------------------------------

CONF=/etc/turnserver.conf
[ -f "$CONF" ] || : > "$CONF"

TMP="$CONF.crossdesk.$$"
trap 'rm -f "$TMP"' EXIT INT TERM

awk '
	/^# --- CrossDesk ---/      { skip = 1; next }
	/^# --- \/CrossDesk ---/    { skip = 0; next }
	!skip                       { print }
' "$CONF" > "$TMP"

{
	echo "# --- CrossDesk ---"
	echo "listening-port=$port"
	echo "listening-ip=$int_ip"
	echo "relay-ip=$int_ip"
	if [ -n "$pub_ip" ]; then
		echo "external-ip=$pub_ip/$int_ip"
	fi
	echo "min-port=$min_port"
	echo "max-port=$max_port"
	echo "realm=crossdesk"
	echo "fingerprint"
	echo "use-auth-secret"
	echo "static-auth-secret=$secret"
	echo "no-multicast-peers"
	echo "# --- /CrossDesk ---"
} >> "$TMP"

mv "$TMP" "$CONF"

# ---- enable and restart ---------------------------------------------------

uci -q set turnserver.general.enabled=1
uci -q commit turnserver

/etc/init.d/turnserver enable >/dev/null 2>&1 || true
/etc/init.d/turnserver restart >/dev/null 2>&1 || /etc/init.d/turnserver start >/dev/null 2>&1 || true

# coturn needs a moment to bind its sockets
i=0
while [ $i -lt 10 ]; do
	if netstat -lnup 2>/dev/null | grep -q ":$port "; then
		break
	fi
	sleep 1
	i=$((i + 1))
done

# ---- report ---------------------------------------------------------------

echo "crossdesk TURN settings:"
echo "  relay port range: $min_port-$max_port"
echo "  listen/relay ip:  $int_ip"
if [ -n "$pub_ip" ]; then
	echo "  external ip:      $pub_ip/$int_ip"
else
	echo "  external ip:      unknown (set the public IP field, coturn needs an IP)"
fi
echo "  shared secret:    ${#secret} characters"
echo
echo "coturn:"
state_running && echo "  running: yes" || echo "  running: no"
if netstat -lnup 2>/dev/null | grep -q ":$port "; then
	echo "  udp $port: listening"
else
	echo "  udp $port: NOT listening"
fi
if netstat -ltn 2>/dev/null | grep -q ":$port "; then
	echo "  tcp $port: listening"
else
	echo "  tcp $port: NOT listening"
fi

if [ -f /etc/config/turnserver ] && ! uci -q get turnserver.general.enabled >/dev/null 2>&1; then
	echo "  warning: turnserver.general.enabled is not set"
fi
