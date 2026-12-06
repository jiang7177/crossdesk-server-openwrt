# Precompiled binary

Put the upstream release binary here, named exactly:

```
prebuilt/crossdesk_server
```

It is installed as `/usr/sbin/crossdesk_server` and is **not** rebuilt by the
OpenWrt build system.

The file currently committed in this directory is the official
`crossdesk_server-linux-amd64` asset of release **v1.1.44** (`ELF 64-bit
LSB, x86-64`, 10.6 MB). Replace it when you build for aarch64 or upgrade the
version.

## Which asset

From <https://github.com/kunkundi/crossdesk-server/releases> pick the asset that
matches the firmware architecture, then drop the version suffix:

| Firmware architecture | Release asset | Local file |
| --- | --- | --- |
| x86_64 (x86/64, generic) | `crossdesk_server-linux-amd64` | `prebuilt/crossdesk_server` |
| aarch64 (armsr/armv8, rk35xx, ...) | `crossdesk_server-linux-arm64` | `prebuilt/crossdesk_server` |

```sh
# x86_64
curl -L -o prebuilt/crossdesk_server \
  https://github.com/kunkundi/crossdesk-server/releases/download/v1.1.44/crossdesk_server-linux-amd64
chmod 0755 prebuilt/crossdesk_server
```

Or let the helper script pick the right asset and verify it:

```sh
./scripts/fetch-prebuilt.sh 1.1.44
```

## Runtime requirements

The upstream binary is a glibc build:

* interpreter `/lib64/ld-linux-x86-64.so.2` (x86_64) or
  `/lib/ld-linux-aarch64.so.1` (aarch64);
* dynamic dependencies `libstdc++.so.6`, `libm.so.6`, `libgcc_s.so.1`,
  `libc.so.6`;
* requires `GLIBCXX_3.4.30` and `GLIBC_2.34`, i.e. OpenWrt 23.05 or newer.

It does not run on musl targets (most routers, e.g. ramips/mt7621, ath79,
ipq40xx) and it does not run on 32-bit targets. OpenSSL, SQLite and spdlog are
statically linked into the binary.

Check a binary before packaging:

```sh
readelf -l prebuilt/crossdesk_server | grep interpreter
readelf -d prebuilt/crossdesk_server | grep NEEDED
strings prebuilt/crossdesk_server | grep -o 'GLIBCXX_[0-9.]*' | sort -u
```
