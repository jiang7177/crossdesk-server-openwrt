#!/bin/sh
#
# Download the CrossDesk Server precompiled release binary for this host
# architecture into feeds/crossdesk/crossdesk-server/prebuilt/crossdesk_server.
#
# Usage:
#   ./scripts/fetch-prebuilt.sh                 # latest pinned version below
#   ./scripts/fetch-prebuilt.sh 1.1.52
#   ./scripts/fetch-prebuilt.sh 1.1.52 arm64    # cross-fetch for another target
#
# The downloaded file is verified to be a 64-bit ELF for the requested
# architecture, but it is NOT verified against a checksum. Compare it with the
# digest published on the GitHub release page when you need that guarantee.

set -eu

REPO=kunkundi/crossdesk-server
DEFAULT_VERSION=1.1.52

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST_DIR=$SCRIPT_DIR/../feeds/crossdesk/crossdesk-server/prebuilt
DEST=$DEST_DIR/crossdesk_server

VERSION=${1:-$DEFAULT_VERSION}

if [ "${2:-}" != "" ]; then
	ARCH=$2
else
	case "$(uname -m)" in
		x86_64|amd64) ARCH=amd64 ;;
		aarch64|arm64) ARCH=arm64 ;;
		*)
			echo "unsupported host architecture $(uname -m), pass amd64 or arm64 explicitly" >&2
			exit 1
			;;
	esac
fi

case "$ARCH" in
	amd64|arm64) ;;
	*) echo "unknown architecture: $ARCH" >&2; exit 1 ;;
esac

fetch() {
	url=$1
	out=$2

	if command -v curl >/dev/null 2>&1; then
		curl -fL --retry 3 --connect-timeout 20 -o "$out" "$url"
	elif command -v wget >/dev/null 2>&1; then
		wget -O "$out" "$url"
	else
		echo "curl or wget is required" >&2
		return 1
	fi
}

mkdir -p "$DEST_DIR"
TMP=$DEST.tmp
trap 'rm -f "$TMP"' EXIT INT TERM

URL=""
for tag in "v$VERSION" "$VERSION"; do
	candidate="https://github.com/$REPO/releases/download/$tag/crossdesk_server-linux-$ARCH"
	echo "trying $candidate"
	if fetch "$candidate" "$TMP"; then
		URL=$candidate
		break
	fi
done

if [ -z "$URL" ]; then
	echo "unable to download the release asset for version $VERSION ($ARCH)" >&2
	exit 1
fi

set -- $(od -An -N20 -tx1 "$TMP")
if [ $# -lt 20 ]; then
	echo "downloaded file is too small to be a valid ELF binary" >&2
	exit 1
fi

if [ "$1" != "7f" ] || [ "$2" != "45" ] || [ "$3" != "4c" ] || [ "$4" != "46" ]; then
	echo "downloaded file is not an ELF binary" >&2
	exit 1
fi

if [ "$5" != "02" ]; then
	echo "downloaded file is not a 64-bit ELF binary" >&2
	exit 1
fi

case "$19$20" in
	3e00) file_arch=amd64 ;;
	b700) file_arch=arm64 ;;
	*)    file_arch=unknown ;;
esac

if [ "$file_arch" != "$ARCH" ]; then
	echo "architecture mismatch: expected $ARCH, got $file_arch" >&2
	exit 1
fi

mv "$TMP" "$DEST"
chmod 0755 "$DEST"

echo "saved $DEST ($ARCH, version $VERSION)"
echo "source: $URL"
echo
echo "The binary is a glibc build and needs OpenWrt 23.05 or newer on"
echo "x86_64/aarch64. Inspect it with:"
echo "  readelf -d $DEST | grep NEEDED"
