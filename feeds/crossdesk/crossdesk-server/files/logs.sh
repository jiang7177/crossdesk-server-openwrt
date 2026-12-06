#!/bin/sh
# LuCI helper: return recent CrossDesk Server log output.

LOGDIR=/var/log/crossdesk

file=""
for candidate in $(ls -t "$LOGDIR"/*.log 2>/dev/null); do
	file=$candidate
	break
done

if [ -n "$file" ]; then
	echo "===== $file ====="
	tail -n 200 "$file"
else
	echo "no log file found in $LOGDIR"
fi

echo
echo "===== syslog ====="
logread 2>/dev/null | grep -i crossdesk | tail -n 50
