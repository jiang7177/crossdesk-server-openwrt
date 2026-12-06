# dist/

�?musl aarch64 固件（本项目实测�?QWRT 25.12.2 / ipq60xx）准备的成品�?
| 文件 | 大小 | 说明 |
| --- | --- | --- |
| `crossdesk-server_1.1.44-11_aarch64_cortex-a53.ipk` | 6.0 MB | 服务端：上游二进�?+ 捆绑�?glibc 运行�?+ 服务脚本 + 管理后台前端 |
| `luci-app-crossdesk-server_1.1.44-11_all.ipk` | 9.8 KB | LuCI 页面、菜单、ACL、中�?繁体翻译 |
| `crossdesk-musl-aarch64-bundle.tgz` | 5.7 MB | 上面�?ipk 用到的运行时原包，手动部署时�?|

## 安装

```sh
opkg install crossdesk-server_1.1.44-11_aarch64_cortex-a53.ipk
opkg install luci-app-crossdesk-server_1.1.44-11_all.ipk
```

ipk �?**gzip(tar)** 封装（OpenWrt 23.05+ �?opkg 要求），不是老的 ar 封装�?装完打开 **服务 �?CrossDesk Server** 设置公网地址并启动即可；管理后台�?`https://<地址>:9099/admin`，需要在界面上设置管理员账号密码�?
## 换机�?/ 换地址

`external_ip` 留空时自动取 LAN 地址；地址列表变化后，服务启动时会�?*原根证书**
重签服务端证书，已信任该根证书的客户端不需要重新导入�?
换到**另一台设�?*时是全新部署，会生成新的根证书，客户端需要重新导入一�?（从新设备的 LuCI 页面下载）�?
## 依赖

* `libc`（musl）与 `openssl-util`（自动签证书用），已声明�?control �?Depends 里�?* 不需�?`libstdcpp`：glibc �?libstdc++ 已经随包放在 `/opt/crossdesk/lib`�?
## 备注

* 二进制通过 `/opt/crossdesk/lib/ld-linux-aarch64.so.1` 加载，`/usr/sbin/crossdesk_server`
  是一个转发到它的包装脚本；卸载包不会�?`/etc/crossdesk`（数据库与证书）�?* 升级上游版本时重新跑 `scripts/build-musl-ipks.js`，并�?`dist/crossdesk-musl-aarch64-bundle.tgz`
  里的二进制换掉�?