# 当前线上版本快照（2026-12-28）

这是改版前从服务器只读复制的当前线上版本，对应 https://ppy.pw 与 https://www.ppy.pw。

- `var/www/ppy-app/`：当前站点根目录。只保留 `index.html` 实际引用的前端构建，以及模型、图标、钱包图标和线上 `deployments.json`。
- `var/www/panpan/`：官网旧页面、文档、介绍页、短视频页和官网后端。`/docs/`、`/css/`、`/js/` 仍由这里提供。
- `opt/ppy/`：当前链、跨链桥、发射台、区块浏览器源码，以及源码目录里的生产构建。
- `etc/nginx/sites-available/default` 与 `etc/systemd/system/`：当前站点配置。配置里只引用环境文件路径，不含密钥内容。

未收录：`node_modules`、历史 `.bak` 备份、旧的未引用前端哈希文件、`bridge-api/data/` 运行时状态（含用户桥接地址）、`/var/lib/panpan-battle/` 积分和钱包数据、`/etc/ppy-credit.env`、`/etc/ppy-bsc-dev.env`、证书私钥。
