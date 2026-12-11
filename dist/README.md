# dist/

为 musl aarch64 固件（本项目实测于 QWRT 25.12.2 / ipq60xx）准备的成品。

| 文件 | 大小 | 说明 |
| --- | --- | --- |
| `crossdesk-server_1.1.52-1_aarch64_cortex-a53.ipk` | 6.3 MB | 服务端：上游 v1.1.52 二进制 + 捆绑的 glibc 运行时 + 服务脚本 + 管理后台前端 |
| `luci-app-crossdesk-server_1.1.52-1_all.ipk` | 15 KB | LuCI 页面、菜单、ACL、中文/繁体翻译 |
| `crossdesk-musl-aarch64-bundle.tgz` | 6.0 MB | 上面的 ipk 用到的运行时原包，手动部署时用 |

## 安装

```sh
opkg install crossdesk-server_1.1.52-1_aarch64_cortex-a53.ipk
opkg install luci-app-crossdesk-server_1.1.52-1_all.ipk
```

ipk 是 **gzip(tar)** 封装（OpenWrt 23.05+ 的 opkg 要求），不是老的 ar 封装。
装完打开 **服务 → CrossDesk Server** 设置公网地址并启动即可；管理后台在
`https://<地址>:9099/admin`（若单独设置了后台端口，则用该端口），需要在界面上设置管理员账号密码。

## 换机器 / 换地址

`external_ip` 留空时自动取 LAN 地址；地址列表变化后，服务启动时会用**原根证书**
重签服务端证书，已信任该根证书的客户端不需要重新导入。

换到**另一台设备**时是全新部署，会生成新的根证书，客户端需要重新导入一次
（从新设备的 LuCI 页面下载）。

## 依赖

* `libc`（musl）与 `openssl-util`（自动签证书用），已声明在 control 的 Depends 里。
* 不需要 `libstdcpp`：glibc 的 libstdc++ 已经随包放在 `/opt/crossdesk/lib`。

## 备注

* 二进制通过 `/opt/crossdesk/lib/ld-linux-aarch64.so.1` 加载，`/usr/sbin/crossdesk_server`
  是一个转发到它的包装脚本；卸载包不会动 `/etc/crossdesk`（数据库与证书）。
* 升级上游版本时重新跑 `scripts/build-musl-ipks.js`，并把 `dist/crossdesk-musl-aarch64-bundle.tgz`
  里的二进制换掉。
