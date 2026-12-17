# 发布 SunPanel 默认图标

工作室和微应用共用 [icon-library](https://github.com/xudong7587/Icon-themes/tree/icon-library) 分支。维护者可以随时发布单个项目，无需重新构建镜像或微应用。微应用 1.8.3 内置七套主题各 48 枚必备图标。首次运行读取官方索引后在后台发起一次整包下载，覆盖七套主题的正选和备选，其中「项目原标」在云端 v4 收录 140 枚，比工作室镜像内置的 137 枚多了 SunnyTV、MediaIndex 和主题工作室。校验后按账号写入缓存，整包中断时可分块补齐。官方站点不可用时可匿名读取 GitHub 的公开图库。

- 微应用按设备当地时间每天凌晨 3 点检查一次清单。错过后，当天 3 点后第一次打开页面或恢复联网时补查。每个浏览器按 Sun-Panel 账号分别缓存。一次检查只请求一份索引，再按需下载有变化的项目。
- 启用官方目录的工作室在用户打开图库或插件访问目录时检查，同一实例 5 分钟内最多检查一次。更新会保留个人修改和删除记录。
- 工作室 1.4.3 在内置主题中保存新图或更改正选后，微应用 1.8.3 会在后台[同步到当前主题和两个选图入口](plugin.md#自动同步当前主题)，无需等到凌晨。工作室的个人改图不会写入官方图库。

## 下载校验与限流

微应用只对固定的公开目录和图包地址发送匿名 GET。下载后验证版本、项目列表、图片尺寸及数据，官方项目和分块另校验 SHA-256。已缓存的同版图包可直接使用。遇到服务器临时限流后，暂停向该站点请求 60 秒，不通过切换分块、单个项目或镜像继续重试。社区主题每日额度单独计算，达到上限仍能同步官方图标。服务器独立执行 IP、并发和次数限制。

## 官方图库发布权限

官方分支仅允许所有者 `xudong7587` 写入。云端定时读取分支。工作室和微应用从固定的 `https://icon-themes.dunn.fun/icon-library/` 读取索引，见[云端部署](cloud.md)。个人工作室保存的图标不会上传。其他作者在[工作室投稿](authors.md)，作品不会进入官方分支。

## 官方维护者发布新项目

在源码根目录安装依赖并单独检出数据分支。以下命令只需执行一次。

```sh
npm ci
npm --prefix widget ci
git clone --single-branch --branch icon-library https://github.com/xudong7587/Icon-themes.git .local/icon-library
```

如果在开发者工作室中增加了项目，请使用工作室数据卷的本机只读副本，保留 `sunpanel.db` 及图像目录。发布时先通过 GitHub CLI 核对所有者身份。以下命令会先拉取最新分支，再提取新增项目的正选和备选，校验并直接发布到 GitHub。再次执行会跳过已有图稿。可先加 `--dry-run` 查看待处理项目，或加 `--only my-app` 限定项目。

```sh
node widget/publish-studio.mjs /path/to/studio-data .local/icon-library
```

只想在本机生成待发布文件时，改用 `node widget/from-studio.mjs /path/to/studio-data .local/icon-library`，然后按文末步骤提交。脚本仅提取七套 SunPanel 内置主题中的新增图稿。检查新增项目的名称、图形、别名、来源及再分发许可。工作室的个人备份、卡片链接、账号、连接凭据、提示词和大图不属于公开图库。

## 从单独的图稿添加或修订

也可直接准备一个项目目录，例如 `.local/art/my-app/`。在其中保存 `project.json`。

```json
{"key":"my-app","title":"My App","aliases":["我的应用"],"tags":["工具"]}
```

在该目录下按主题放置图稿，例如 `sun-ios4/default.png` 是正选，`sun-ios4/01.png` 和 `sun-ios4/02.webp` 是备选。每套最多 7 张备选。可用的主题目录为 `sun-macos`、`sun-luminous`、`sun-ios4`、`sun-skeuomorphic`、`sun-frosted`、`sun-neumorphic`、`sun-original`。

```sh
node widget/library.mjs put .local/icon-library .local/art/my-app
```

工具校验边距、尺寸和重复图稿。补充缺少的主题会保留其余主题。修改既有名称、别名或替换已有主题时，加 `--replace` 并提供该主题的完整正选和备选。

## 手动发布到 GitHub

在图标分支检查生成的文件，再提交和推送。只有作者的开发环境需要 Git 写权限，容器和微应用只读取公开文件。

```sh
cd .local/icon-library
git status --short
git add index.json projects/
if test -d icons256; then git add icons256/; fi
git diff --cached --stat
git commit -m "Update SunPanel icons"
git push origin HEAD:icon-library
```

`index.json` 包含递增版本和各项目的 SHA-256。每份 `projects/<摘要>.json` 保存跨主题的 256 像素 WebP 和 64 像素预览。新增正选另存 `icons256/<摘要>.png` 供旧版工作室使用。1.4.4 起，Docker 工作室直接校验并保存项目中的 WebP，无需额外下载 PNG。保留旧版本引用的文件，避免缓存中的旧清单失效。需要修订时重新发布更高版本。

源码中的 `widget/library-index.json` 对应安装包实际内置的内容。只更新图标分支时不要更改它，否则旧包可能跳过尚未内置的图稿。
