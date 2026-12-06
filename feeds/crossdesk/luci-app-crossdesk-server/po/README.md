# 翻译（i18n）

LuCI 的字符串用 `_('...')` 包裹，`.po` 在构建时由 `luci.mk` 编译成 `.lmo`，
安装到 `/usr/lib/lua/luci/i18n/<domain>.<lang>.lmo`，运行时由 dispatcher 汇总成
`window.TR`（键是字符串哈希）供前端查询。

## 现有语言

| 目录 | 目标语言代码 | 安装的 `.lmo` | 说明 |
| --- | --- | --- | --- |
| `po/zh_Hans/` | `zh-cn` | `crossdesk-server.zh-cn.lmo` | 简体中文 |
| `po/zh_Hant/` | `zh-tw` | `crossdesk-server.zh-tw.lmo` | 繁体中文 |
| — | `en` | — | 英文是 msgid 原文，不需要 po |

目录名用 `zh_Hans` / `zh_Hant`（LuCI 的约定，与 Weblate 一致），
`luci.mk` 会映射到运行时的 `zh-cn` / `zh-tw`。

切换语言：**系统 → 系统 → 语言和界面**，或登录时选择。

## 新增一种语言

```sh
mkdir -p po/de
cp po/templates/crossdesk-server.pot po/de/crossdesk-server.po
# 翻译 msgstr，然后校验
node ../../../scripts/po2lmo.js --check po/de/crossdesk-server.po
```

`msgid` 不要改，`%s` / `%d` 的数量必须和原文一致（`--check` 会检查）。

## 没有 LuCI 构建环境时

`luci.mk` 会自动调用 `po2lmo`，正常情况下不需要手动处理。要在设备上直接验证或
临时安装时，可以用仓库里自带的实现：

```sh
node scripts/po2lmo.js <in.po> <out.lmo>     # 编译
node scripts/po2lmo.js --check <in.po>       # 校验：漏翻、重复、占位符不匹配
node scripts/po2lmo.js --dump <file.lmo>     # 反解，检查内容
node scripts/po2lmo.js --hash "Service status"   # 打印查找哈希
```

生成的文件名必须是 `<domain>.<lang>.lmo`，device 上放到 `/usr/lib/lua/luci/i18n/`：

```sh
node scripts/po2lmo.js po/zh_Hans/crossdesk-server.po /tmp/crossdesk-server.zh-cn.lmo
scp /tmp/crossdesk-server.zh-cn.lmo root@192.168.1.1:/usr/lib/lua/luci/i18n/
```

刷新 LuCI 页面即可；不需要重启服务。

## 更新模板

```sh
node scripts/po2lmo.js --pot po/zh_Hans/crossdesk-server.po po/templates/crossdesk-server.pot
```
