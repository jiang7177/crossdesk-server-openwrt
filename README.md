# CrossDesk Server for OpenWrt

把 [crossdesk-server](https://github.com/kunkundi/crossdesk-server) 打包成 OpenWrt 服务，
并提供一个 LuCI 前端。**后端直接使用上游发布的预编译二进制**，不在 OpenWrt 构建树里编译 C++ 源码。

CrossDesk Server 为 CrossDesk 客户端提供：设备注册、在线状态、WebRTC 信令（WSS）、
临时 TURN 凭据，以及一个内置的 Web 管理后台。

---

## 1. 包组成

| 包 | 内容 |
| --- | --- |
| `crossdesk-server` | 预编译二进制、procd 服务脚本、UCI 配置、自签名证书生成、状态/日志辅助脚本 |
| `luci-app-crossdesk-server` | LuCI 页面：运行状态与统计、启停/重启、全部配置项、日志查看、下载根证书、跳转管理后台 |

```
openwrt-crossdesk/
├── feeds/crossdesk/
│   ├── crossdesk-server/
│   │   ├── Makefile
│   │   ├── files/                     # 服务脚本、UCI 默认值、helper
│   │   ├── admin-web/                 # 管理后台前端静态文件（不内嵌在二进制里）
│   │   └── prebuilt/                  # crossdesk_server（x86_64 版已放入）
│   └── luci-app-crossdesk-server/
│       ├── Makefile
│       ├── htdocs/.../overview.js     # LuCI 视图
│       ├── root/usr/share/luci/menu.d/
│       ├── root/usr/share/rpcd/acl.d/
│       └── po/                        # templates + zh_Hans + zh_Hant
├── scripts/
│   ├── fetch-prebuilt.sh              # 下载并用 ELF 头校验对应架构的二进制
│   └── po2lmo.js                      # 不依赖 LuCI 构建树的 po → lmo 工具
├── dist/                              # musl aarch64 的 glibc 运行时捆绑包
└── README.md
```

---

## 2. 兼容性（先读这一段）

上游只发布 **Linux glibc** 的 amd64 / arm64 二进制，实际依赖（已用 `readelf` 核对 1.1.52）：

```
interpreter : /lib64/ld-linux-x86-64.so.2      (x86_64)
NEEDED      : libstdc++.so.6, libm.so.6, libgcc_s.so.1, libc.so.6
GLIBC       : <= 2.34
GLIBCXX     : <= 3.4.30
```

因此：

* **可用**：`x86_64`（x86/64、generic）与 `aarch64`（armsr/armv8、rk35xx 等）且使用 **glibc** 的目标，OpenWrt **23.05 或更新**（GCC 12 才提供 `GLIBCXX_3.4.30`）。
* **不可用**：musl 目标（ramips/mt7621、ath79、ipq40xx 等绝大多数路由器）、32 位目标（arm、mips、mipsel）。这些平台需要从源码用 musl 交叉编译，本包不做这件事。
* OpenSSL、SQLite、spdlog 已经静态链接进二进制，不需要额外装 `libopenssl`。
* **musl 固件**（绝大多数路由器的官方固件）不能直接运行，见第 11 节的 glibc 运行时捆绑方案。
* `/var` 在 OpenWrt 上是 tmpfs 符号链接，而二进制把路径写死为 `/var/lib/crossdesk`、`/var/log/crossdesk`；本包用符号链接把它们映射到持久化目录，见第 6 节。

---

## 3. 准备预编译二进制

仓库里已经放好 **v1.1.52 的 amd64 二进制**（`feeds/crossdesk/crossdesk-server/prebuilt/crossdesk_server`），
x86_64 固件可以直接编译。换架构或换版本时按下述方法替换。

把上游 Release 的对应文件放到 `feeds/crossdesk/crossdesk-server/prebuilt/crossdesk_server`。

```sh
# 自动按本机架构下载并校验 ELF 头
./scripts/fetch-prebuilt.sh 1.1.52

# 交叉下载（例如在 x86 电脑上为 aarch64 固件准备）
./scripts/fetch-prebuilt.sh 1.1.52 arm64
```

或者手动下载：

```sh
# x86_64
curl -L -o feeds/crossdesk/crossdesk-server/prebuilt/crossdesk_server \
  https://github.com/kunkundi/crossdesk-server/releases/download/v1.1.52/crossdesk_server-linux-amd64

# aarch64
curl -L -o feeds/crossdesk/crossdesk-server/prebuilt/crossdesk_server \
  https://github.com/kunkundi/crossdesk-server/releases/download/v1.1.52/crossdesk_server-linux-arm64

chmod 0755 feeds/crossdesk/crossdesk-server/prebuilt/crossdesk_server
```

> 包里的 `PKG_VERSION` 是 1.1.52，可以自由改成别的版本；`scripts/fetch-prebuilt.sh` 的第一个参数就是版本号。
> 二进制没有内置版本号，LuCI 显示的版本来自打包时写入的 `/usr/libexec/crossdesk-server/version`。

---

## 4. 编译

### 方式 A：OpenWrt SDK

```sh
cd openwrt-sdk-*
echo "src-link crossdesk /absolute/path/to/openwrt-crossdesk/feeds/crossdesk" >> feeds.conf.default
./scripts/feeds update crossdesk
./scripts/feeds install crossdesk-server
./scripts/feeds install luci-app-crossdesk-server

make menuconfig
#   LuCI -> Applications -> luci-app-crossdesk-server
#   会自动选中 Network -> Remote Access -> crossdesk-server

make package/crossdesk-server/compile V=s
make package/luci-app-crossdesk-server/compile V=s
```

产物在 `bin/packages/<arch>/crossdesk/`。

### 方式 B：直接放进 buildroot

```sh
cp -r feeds/crossdesk/crossdesk-server        openwrt/package/
cp -r feeds/crossdesk/luci-app-crossdesk-server openwrt/package/
cd openwrt && make menuconfig    # 同上选择
```

`luci-app-crossdesk-server/Makefile` 通过 `$(TOPDIR)/feeds/luci/luci.mk` 工作，
所以构建树里必须已经安装 **luci feed**（标准 `feeds.conf.default` 里都有）。

### 方式 C：只装 ipk

```sh
opkg install crossdesk-server_1.1.52-1_x86_64.ipk
opkg install luci-app-crossdesk-server_1.1.52-1_all.ipk
```

如果 `libstdcpp` 缺失，先 `opkg update && opkg install libstdcpp libgcc`；
证书自动生成还需要 `openssl-util`（建议一起装上，否则要自己放证书）。

### 方式 D：没有 SDK，直接生成 ipk

`scripts/mkipk.js` 可以不依赖 buildroot、也不依赖 `ar`/`tar` 命令，直接在 Windows 或
Linux 上拼出 ipk；`scripts/build-musl-ipks.js` 用它给本项目的 musl + glibc 运行时变体打两个包：

```sh
mkdir -p .build/bundle
tar -xzf dist/crossdesk-musl-aarch64-bundle.tgz -C .build/bundle

node scripts/po2lmo.js feeds/crossdesk/luci-app-crossdesk-server/po/zh_Hans/crossdesk-server.po \
  .build/crossdesk-server.zh-cn.lmo
node scripts/po2lmo.js feeds/crossdesk/luci-app-crossdesk-server/po/zh_Hant/crossdesk-server.po \
  .build/crossdesk-server.zh-tw.lmo

node scripts/build-musl-ipks.js --arch aarch64_cortex-a53 --version 1.1.52-1
```

产物在 `dist/`，装法就是 `opkg install dist/*.ipk`。

**注意 ipk 有两种封装**，用错会被 opkg 判为 `Malformed package file`：

| 封装 | 结构 | 适用 |
| --- | --- | --- |
| `ar` | `!<arch>` + `debian-binary`、`control.tar.gz`、`data.tar.gz` | 旧版 opkg |
| `tar` | **gzip**(tar{`./debian-binary`、`./data.tar.gz`、`./control.tar.gz`}) | OpenWrt 23.05 之后（含 QWRT 25.12） |

`mkipk.js` 默认 `ar`，加 `--format tar` 生成新封装。判断方法：`head -c 8 xxx.ipk`
是 `!<arch>` 就是 ar，是 `1f 8b` 就是 gzip(tar)。

---

## 5. 首次配置

### LuCI

**服务 → CrossDesk Server**：

1. 填 **公网地址**（`external_ip`）：客户端用来访问这台机器的公网 IP 或域名，留空会在启动时自动探测 WAN 地址。
2. 确认 **信令端口**（默认 `9099`）。
3. 点 **启动** 即可立即运行；勾选 **开机自启** 后点 **保存并应用**，下次开机自动启动。首次启动会自动生成根证书与服务端证书，并生成 TURN 共享密钥。
4. 需要管理后台时，填 **管理员账号 / 密码** 再保存，然后点页面上方的 **打开管理后台**。

### UCI

```sh
uci set crossdesk-server.main.enabled='1'
uci set crossdesk-server.main.external_ip='203.0.113.10'
uci set crossdesk-server.main.admin_username='admin'
uci set crossdesk-server.main.admin_password='change-me'
uci commit crossdesk-server
/etc/init.d/crossdesk-server start
```

`enabled` 只决定开机是否自动启动；`/etc/init.d/crossdesk-server start` 任何时候都能手动拉起服务。
安装时 postinst 已经执行过 `enable`，所以只需要控制 `enabled` 这一个开关。

### 管理后台

管理后台**不在 LuCI 里**，而是服务端自己在同一端口提供的页面：`https://<地址>:9099/admin`。
启用需要两个条件：

1. `admin_username` / `admin_password` 都非空（界面上的「管理后台」小节，或 `uci set`）；
   两者为空时页面只显示 "Admin dashboard is not enabled."。
2. 前端资源就位。上游把控制台前端作为**静态文件**发布，没有编进二进制
   （`index.html`、`admin.css`、`admin.js`、`crossdesk-logo.png`），
   本包安装到 `/usr/share/crossdesk/admin`，并通过 `CROSSDESK_ADMIN_WEB_DIR` 指给服务端。
   缺文件时 `/admin` 返回 500 和 "Admin frontend assets were not found."。

登录后通过 `/api/admin/*` 查看在线/日活、活动会话、设备数据、容量与限流、公告等。
浏览器会提示自签名证书不受信任，导入根证书后即可正常打开。

从 1.1.45 起可以把后台拆到**独立端口**：设置 `admin_port`（例如 `9100`）后，`/admin`
不再占用信令端口，而是监听在 `admin_bind`（默认 `127.0.0.1`）。这样可以把后台只暴露给
内网或路由器本机；改成 `0.0.0.0` 时需要自己放行该端口的防火墙。留空即保持原来的行为。

### 证书

首次启动自动生成根证书 + 服务端证书，文件名固定为 `api.crossdesk.cn_*.crt` / `.key`。
证书的 SAN 自动包含：`external_ip`、本机 LAN 地址、`internal_ip`、`public_host`、主机名、
`127.0.0.1`、`localhost`。

**换了地址不用重装，也不用让客户端重导根证书**：启动时会把当前地址列表和
`certs/.san` 里记录的比较，不一致就用**原来的根证书**重签服务端证书
（`gen-certs.sh --reuse-ca`）。根证书指纹保持不变，已信任的客户端继续有效。

手动触发：`/etc/init.d/crossdesk-server regen_cert`（这个会连根证书一起换）。

### 使用公网 CA 的证书

服务端只读两个固定文件名：

```
<data_dir>/lib/certs/api.crossdesk.cn_bundle.crt   证书链：叶子在前，中间证书在后
<data_dir>/lib/certs/api.crossdesk.cn.key          私钥，不能有密码
```

默认就是 `/etc/crossdesk/lib/certs/`（`/var/lib/crossdesk` 是指向它的符号链接）。

你下载到的文件一般是：

| 文件 | 内容 | 对应 |
| --- | --- | --- |
| `xxx.crt` / `cert.pem` | 叶子证书，1 个 `BEGIN CERTIFICATE` | bundle 的第一段 |
| `xxx.pem` / `chain.crt` / `ca_bundle.crt` | 中间证书，可能有多张 | 接在叶子后面 |
| `xxx.key` | 私钥 | `api.crossdesk.cn.key` |

分不清就先看一眼：

```sh
grep -c 'BEGIN CERTIFICATE' xxx.pem          # 1 = 叶子，>1 = 已含中间证书
openssl x509 -in xxx.crt -noout -subject -issuer -ext subjectAltName
openssl pkey -in xxx.key -noout -check       # 有密码会要求输入
```

一步安装（推荐）：

```sh
/usr/libexec/crossdesk-server/install-cert.sh \
  --cert 叶子.crt --key 私钥.key --chain 中间证书.crt
```

它在 LuCI 里也有两个入口（**服务 → CrossDesk Server → 证书**）：

1. **上传 .zip 并导入**：把 CA 打包的 zip（`域名.crt`、`域名.pem`、`域名_issuerCertificate.crt`、
   `域名.key`，目录结构随意）选上即可。zip 传到 `/tmp`，脚本自动找私钥、按公钥匹配定位叶子证书、
   顺着 issuer/subject 关系重建中间证书链（根证书自动排除），再交给 `install-cert.sh` 安装。
2. **从路径导入**：填写三个路径（叶子证书 / 私钥 / 中间证书链，最后一个可留空），
   点 **从路径导入**。文件可以先用 scp 放到 `/tmp`。

页面上的 **恢复自签证书** 会删掉导入的证书、把 `auto_cert` 打开并重启，回到自动签发的自签证书
（原有根证书若还在会被复用，指纹不变）。

它会校验证书与私钥是否匹配、私钥是否加密、把叶子+中间证书拼成 bundle、
按 644/600 装到固定路径、把 `auto_cert` 关掉（**不关的话下次启动会被自签逻辑覆盖**），
最后重启服务并打印证书信息。

手动安装等价于：

```sh
/etc/init.d/crossdesk-server stop
uci set crossdesk-server.main.auto_cert='0'; uci commit crossdesk-server
cat 叶子.crt 中间证书.crt > /etc/crossdesk/lib/certs/api.crossdesk.cn_bundle.crt
cp 私钥.key /etc/crossdesk/lib/certs/api.crossdesk.cn.key
chmod 644 /etc/crossdesk/lib/certs/api.crossdesk.cn_bundle.crt
chmod 600 /etc/crossdesk/lib/certs/api.crossdesk.cn.key
/etc/init.d/crossdesk-server start
```

要点：

* **不要把根证书放进链里**，公信 CA 的根客户端本来就有。
* 私钥不能带密码，否则服务起不来；用 `openssl pkey -in 旧.key -out clear.key` 去掉。
* **证书的 SAN 必须包含客户端实际使用的地址**。公网 CA 不签 IP，所以只能走域名 + DDNS：
  把 `external_ip` 改成域名，客户端也填域名，并确保 9099 端口外网可达。
* 续期后重新拷一次证书（或再跑一次 `install-cert.sh`）并重启服务。

验证：

```sh
echo | openssl s_client -connect 127.0.0.1:9099 -servername 你的域名 \
  -CAfile /etc/ssl/certs/ca-certificates.crt 2>&1 | grep Verify
# 期望：Verify return code: 0 (ok)
```

### 端口

| 端口 | 协议 | 用途 |
| --- | --- | --- |
| 9099 | TCP | WSS 信令、`/stats`、管理后台（同一端口） |
| 3478 | TCP/UDP | STUN / TURN（使用 coturn 时） |
| 50000–60000 | UDP | TURN 中继（使用 coturn 时） |

界面里的 **开放防火墙端口** 会为这些端口创建 WAN ACCEPT 规则
（规则名固定为 `crossdesk_signal`、`crossdesk_turn`、`crossdesk_relay`，关闭该开关时会删除）。
如果路由器前面还有一层 NAT，需要自己在上级设备做端口转发。

---

## 6. 客户端接入

1. **导入根证书**：LuCI 页面点 **下载根证书**，得到 `crossdesk-server-root.crt`，
   按平台导入系统信任库。

   ```powershell
   # Windows（管理员）
   certutil -addstore "Root" "crossdesk-server-root.crt"
   ```

   ```sh
   # Linux
   sudo cp crossdesk-server-root.crt /usr/local/share/ca-certificates/
   sudo update-ca-certificates
   ```

   iOS/iPadOS 还要在 **设置 → 通用 → 关于本机 → 证书信任设置** 里启用完全信任。

   根证书实际位于 `$(data_dir)/lib/certs/api.crossdesk.cn_root.crt`，
   也可以直接 `scp` 下来。证书里的 SAN 包含公网地址、内网地址、主机名、`127.0.0.1`、`localhost`。

2. **桌面端**：设置 → 常规 → 自建服务配置，填服务器 IP/域名和端口 `9099`，
   勾选启用并保存。控制端与被控端必须使用同一台服务器。

3. **Web 客户端**：在主脚本加载前设置 `window.CROSSDESK_CONFIG.signalingUrl`，
   浏览器同样要信任上面的根证书。

4. 换地址/换域名后需要 **重新生成证书**（页面上的按钮或 `/etc/init.d/crossdesk-server regen_cert`），
   并让所有客户端重新信任新的根证书。

---

## 7. 搭配 coturn（可选）

不装 coturn 时只能 P2P 直连，跨 NAT / 对称 NAT 场景会连不上。
OpenWrt 官方源里已经有 `coturn` 包（`opkg install coturn`）。服务端只负责签发
临时 TURN 凭据，实际中继由 coturn 完成，两边必须使用**同一个** `static-auth-secret`。

关键参数对应关系：

| CrossDesk Server（本包） | coturn |
| --- | --- |
| `auth_secret` | `static_auth_secret` / `--static-auth-secret` |
| `turn_port` | `listening_port` / `--listening-port` |
| `turn_min_port` / `turn_max_port` | `min_port` / `max_port` |
| `public_host` | `--external-ip=<公网>/<内网>` 的公网部分 |
| `internal_ip` | `--listening-ip`、`--relay-ip` |

OpenWrt 的 coturn 包用 UCI（`/etc/config/coturn`）配置，选项名以
`cat /etc/config/coturn` 为准，至少需要：启用、`realm crossdesk`、`use_auth_secret 1`、
`static_auth_secret` 与本包 `auth_secret` 一致、`min_port/max_port` 与界面一致。

`auth_secret` 在页面上可以直接看到和复制：打开页面时如果它是空的会自动填入 64 位随机值，
也可以点 **生成新密钥** 重新生成、点 **复制密钥** 复制到剪贴板。生成后记得**保存并应用**，
再把同一个值填进 coturn 的 `static_auth_secret`——两边不一致时客户端拿到的 TURN 凭据会验证失败。

不经过页面时，服务端在启动时如果发现 `auth_secret` 为空也会自动生成并写回 UCI。

`auth_secret` 只放在服务端，**不要**填进客户端。

默认情况下 coturn 会拒绝把流量中继到私网网段（`10/8`、`172.16/12`、`192.168/16`、`169.254/16`）；
如果确实要通过 TURN 访问内网设备，需要按 coturn 文档添加 `--allowed-peer-ip=<地址>`。

---

## 8. 存储、路径与持久化

二进制把路径写死，运行时要求：

```
/var/lib/crossdesk/certs/api.crossdesk.cn_bundle.crt
/var/lib/crossdesk/certs/api.crossdesk.cn.key
/var/lib/crossdesk/db/crossdesk-server.db
/var/log/crossdesk/crossdesk-server*.log
```

OpenWrt 的 `/var` 在 tmpfs 上，重启即丢。初始化脚本在启动时做两件事：

```
/var/lib/crossdesk  ->  $(data_dir)/lib         默认 /etc/crossdesk/lib
/var/log/crossdesk  ->  $(log_dir)              默认不建立，保持在 tmpfs
```

* `data_dir` 默认 `/etc/crossdesk`，里面存 `lib/db/crossdesk-server.db`、`lib/certs/*`。
  想减少闪存写入或空间紧张，可以指到外置存储，例如 `/mnt/sda1/crossdesk`。
* `log_dir` 留空时日志写 `/var/log/crossdesk`（重启清空）；要长期保留就指定持久化目录。
* 卸载前请自行备份 `$(data_dir)/lib`，其中 `root-ca.key` 一旦丢失，以后就无法用同一根证书续签服务端证书。

改 `data_dir` 后重启服务即可，脚本会自动重建符号链接；如果 `/var/lib/crossdesk` 原来已经是真实目录，会先把内容搬过去。

---

## 9. UCI 选项

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | 0 | 开机自启；不影响手动 `start` |
| `port` | 9099 | 信令/HTTPS/管理后台端口 |
| `external_ip` | 空 | 公网地址，空则自动探测 WAN |
| `internal_ip` | 空 | 内网地址，仅用于证书 SAN 与 coturn 参考 |
| `public_host` | 空 | 对外公布的 TURN 域名，空则用 `external_ip` |
| `data_dir` | /etc/crossdesk | 数据目录（数据库 + 证书） |
| `log_dir` | 空 | 日志目录，空=tmpfs |
| `auto_cert` | 1 | 缺证书时自动生成 |
| `turn_port` | 3478 | TURN 端口 |
| `turn_min_port` / `turn_max_port` | 50000 / 60000 | 中继端口范围 |
| `auth_secret` | 空 | TURN 共享密钥；页面留空会自动填入随机值，启动时为空也会自动生成 |
| `turn_credential_ttl` | 3600 | 临时凭据有效期（60–86400 秒） |
| `ice_servers` | 空 | 自定义 ICE JSON 数组，覆盖默认列表 |
| `admin_username` / `admin_password` | 空 | 管理后台账号，两者都为空则关闭后台 |
| `admin_port` | 空 | 独立的管理后台 HTTPS 端口；空=与信令共用端口（1.1.45+ 新增） |
| `admin_bind` | 127.0.0.1 | 独立后台端口的绑定地址，仅在设置了 `admin_port` 时生效 |
| `admin_session_hours` | 8 | 新签发管理会话的有效期（1–168 小时） |
| `risk_source_failures` | 20 | 同一来源的密码失败次数达到该值后开始冷却 |
| `risk_pair_failures` | 5 | 同一设备对的失败次数阈值 |
| `risk_initial_cooldown` | 60 | 初始冷却时长（秒） |
| `risk_max_cooldown` | 14400 | 最大冷却时长（秒） |
| `log_retention_days` | 185 | 日志保留 |
| `offline_retention_days` | 180 | 离线设备保留 |
| `retention_interval` | 3600 | 清理周期（秒） |
| `max_connections` | 8192 | 最大连接数 |
| `max_handshakes` | 128 | 最大并发握手 |
| `auth_workers` | 2 | 认证线程数 |
| `max_nofile` | 32768 | 文件描述符上限（procd 通过 prlimit 设置） |
| `open_firewall` | 0 | 自动创建 WAN 放行规则 |

这些都是通过环境变量传给二进制的（二进制本身没有命令行参数，只有第一个参数是端口）。

---

## 10. 运维与排查

```sh
/etc/init.d/crossdesk-server start|stop|restart|enable|disable
/etc/init.d/crossdesk-server regen_cert      # 重新生成证书
logread -e crossdesk                          # 服务输出
ls -l /var/lib/crossdesk /var/log/crossdesk    # 符号链接是否正确
```

检查状态接口（用本次生成的证书）：

```sh
curl --fail --cacert /etc/crossdesk/lib/certs/api.crossdesk.cn_root.crt \
  https://127.0.0.1:9099/stats
```

常见问题：

| 现象 | 处理 |
| --- | --- |
| 服务起不来，日志 `Fatal error` | 多半是证书或数据库路径没准备好：确认 `/var/lib/crossdesk` 是指向 `$(data_dir)/lib` 的符号链接，目录可写 |
| 日志提示缺 `libstdc++.so.6` | `opkg install libstdcpp libgcc`；仍失败说明目标不是 glibc 或 OpenWrt 版本过旧 |
| 证书没生成 | `opkg install openssl-util`，或在界面点 **重新生成证书**；`external_ip` 必须非空 |
| 浏览器/客户端证书告警 | 根证书没导入，或换过证书后没重新信任 |
| 客户端连不上但状态正常 | 端口没放行（`open_firewall` 或上级 NAT），或客户端与服务端不在同一服务器 |
| 管理后台提示 "not enabled" | `admin_username` 与 `admin_password` 至少一个为空，设好后重启服务 |
| `/admin` 返回 500 "assets were not found" | 缺 `/usr/share/crossdesk/admin/` 下的 4 个前端文件，见第 5 节 |
| 能连上但画面黑屏/卡顿 | 需要 coturn 中继，见第 7 节 |

---

## 11. musl 固件的临时方案（glibc 运行时捆绑）

官方 musl 固件（包括 QWRT、OpenWrt 官方 ipq60xx/ramips 等）不能直接跑上游二进制，
会报 `ash: /usr/sbin/crossdesk_server: not found` —— 其实是缺 `/lib/ld-linux-aarch64.so.1`。

不改上游产物也能跑：把 aarch64 的 glibc 运行时和二进制放在一起，用**自带的动态加载器**启动，
内核只负责执行，libc 完全由捆绑的 glibc 提供。

```sh
# 1. 组装运行时（在能联网的机器上，取 Ubuntu 22.04 arm64 的库）
#    libc6 2.35 + libstdc++6 12.3.0 + libgcc-s1 12.3.0
#    需要：ld-linux-aarch64.so.1 libc.so.6 libm.so.6 libdl.so.2
#          libpthread.so.0 libstdc++.so.6 libgcc_s.so.1

# 2. 放到路由器（overlay，持久化）
mkdir -p /opt/crossdesk/{bin,lib}
#    bin/crossdesk_server  = 上游 crossdesk_server-linux-arm64
#    lib/*                 = 上面那些 .so

# 3. 用包装脚本顶替二进制，init 脚本与 LuCI 无需改动
cat > /usr/sbin/crossdesk_server <<'EOF'
#!/bin/sh
exec /opt/crossdesk/lib/ld-linux-aarch64.so.1 \
     --library-path /opt/crossdesk/lib \
     /opt/crossdesk/bin/crossdesk_server "$@"
EOF
chmod 755 /usr/sbin/crossdesk_server /opt/crossdesk/lib/ld-linux-aarch64.so.1
```

要点：

* 只需要能执行，不需要改内核；glibc 2.35 满足二进制要求的 `GLIBC_2.34` + `GLIBCXX_3.4.30`。
* 额外占用约 25 MB（10 MB 二进制 + 4.7 MB 库，压缩后 5.7 MB），内存占用与 glibc 版一致。
* 这样启动时进程 `comm` 是加载器（`ld-linux-aarch6`）而不是 `crossdesk_serve`，
  `status.sh` 已同时匹配命令行，界面状态显示正常。
* 这是一个绕过方案：能跑、功能完整，但升级上游版本时要整套替换；要长期维护建议按第 4 节的
  musl 交叉编译路线产出真正的 musl 二进制。

已在 QWRT 25.12.2（ipq60xx / aarch64_cortex-a53 / musl）上验证：服务正常监听 9099，
`/stats` 返回统计，证书链自校验通过，LuCI 页面与 RPC（状态、重启、下载根证书）均可用。

---

## 12. 多语言与翻译

页面内置三种语言：英文（msgid 原文）、简体中文、繁体中文。

| po 目录 | 运行时语言码 | 生成的 `.lmo` |
| --- | --- | --- |
| `po/zh_Hans/` | `zh-cn` | `crossdesk-server.zh-cn.lmo` |
| `po/zh_Hant/` | `zh-tw` | `crossdesk-server.zh-tw.lmo` |
| `po/templates/` | — | 供新增语言使用的模板 |

切换语言：LuCI → **系统 → 系统 → 语言和界面**（或登录页选择）。

打包时 `luci.mk` 会自动调用 `po2lmo`，`.lmo` 安装到 `/usr/lib/lua/luci/i18n/`，
无需手工介入。只有在没有 LuCI 构建环境（例如直接往设备上放文件）时才需要手动编译，
这时用仓库自带的实现：

```sh
node scripts/po2lmo.js --check po/zh_Hans/crossdesk-server.po   # 漏翻、重复、占位符检查
node scripts/po2lmo.js po/zh_Hans/crossdesk-server.po /tmp/crossdesk-server.zh-cn.lmo
scp /tmp/crossdesk-server.zh-cn.lmo root@192.168.1.1:/usr/lib/lua/luci/i18n/
```

这个 `po2lmo.js` 是照着 LuCI 的 `po2lmo.c` 重写的：同样的 `sfh_hash` 键、同样的
4 字节对齐字符串表与索引布局。**对设备上真实的 `arpbind.zh-cn.lmo`、`luci-app-modem-data.zh-cn.lmo`
做反解再重编码，结果逐字节一致**；哈希也与运行时一致（`System → 5675672c → 系统`）。

新增语言：复制 `po/templates/crossdesk-server.pot` 到 `po/<lang>/crossdesk-server.po`，
翻译 `msgstr`（`msgid` 不能改，`%s` 数量必须一致），再 `--check` 校验。
细节见 [po/README.md](<openwrt-crossdesk/feeds/crossdesk/luci-app-crossdesk-server/po/README.md>)。

---

## 13. 许可
上游 CrossDesk Server 使用 **LGPL-3.0**，本仓库的打包脚本与 LuCI 前端沿用同一许可。
预编译二进制来自上游 Release，版权归原作者所有。
