# Icon-themes 社区市场 · 维护者指南

[工作室 1.3.1 和插件 1.7.3](https://github.com/xudong7587/Icon-themes/releases/tag/widget-v1.7.3) 沿用已有的公开目录格式。Compose 默认配置和 GitHub 发行包均读取 [xudong7587/Icon-themes](https://github.com/xudong7587/Icon-themes) 的目录。独立插件不依赖工作室，浏览市场不需要 GitHub 登录或令牌。

## 分工

| 谁来维护 | 保存内容 | 更新方式 |
| --- | --- | --- |
| 主仓库维护者 | `market/index.json`，只含审核通过的名称、署名、分类、应用标识、版本、固定链接与 SHA-256 | 审核一套更新一条记录 |
| 主题作者 | 自己公开仓库中的 `theme.json` 和 `part-*.json` | 每版使用独立提交并重新报审 |
| 插件和工作室 | 内置六套 SunPanel 风格主题和「项目原标」，工作室另有五套绿联主题 | 内置图稿随软件版本更新，绿联不进入社区市场 |

作者可以新建公开作品仓库，或 fork 一份空白模板。无需复制整套工作室代码，也无需向主仓库提交图稿。用户可以删除或改名自己的仓库，这时新用户可能无法下载该版。已安装到工作室的副本、浏览器已成功缓存的当前主题以及所有内置主题可以继续使用。必要时从目录下架并请作者重新投稿。

## 官方仓库与自建市场

官方投稿会在正文预填 `@xudong7587`，方便维护者收到提及通知。自建仓库不会预填此账号。通知渠道由 GitHub 账号的个人设置决定。使用已有配置升级时，若原先显式设置了 `MARKET_REPO=`，请改为 `MARKET_REPO=xudong7587/Icon-themes` 后重建容器。

如需单独维护一个社区目录，请按下面步骤配置。

1. 在主仓库的 `main` 分支放置 `market/index.json`，可从空数组开始。启用 Issues，并在 GitHub 的 Watch → Custom 中订阅 Issues，检查站内或邮件通知。投稿链接由工作室预填，作者在 GitHub 网页确认创建后才会产生通知。参考 [GitHub Issue 创建方式](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue)和[通知设置](https://docs.github.com/en/subscriptions-and-notifications/get-started/configuring-notifications)。
2. 将工作室 Compose 项目的 `.env` 中的 `MARKET_REPO` 设为实际的 `用户名/仓库名`，重新创建工作室。留空时仍可离线使用，投稿入口隐藏。打开「主题市场」即可查看目录。投稿按钮只在完整工作室里显示。
3. 在已安装依赖的源码根目录构建联网插件。下面以官方仓库为例。自建时请替换为自己的仓库。构建会把主仓库写入插件，普通安装者无需再设置。

```sh
MARKET_REPO='xudong7587/Icon-themes' npm --prefix widget run pack
```

联网包位于 `widget/packages/online/`。普通 `npm --prefix widget run pack` 生成 `widget/packages/` 下的离线包。两者按需选一种，标准版和悬浮版也只安装其一。联网版增加 [Sun-Panel 网络权限](https://doc.sun-panel.top/zh_cn/micro_app_dev/config.html)，只放行 `raw.githubusercontent.com`。插件通过[平台接口](https://doc.sun-panel.top/zh_cn/micro_app_dev/api.html)获取公开 JSON，联网版请通过 HTTPS 或本机回环地址访问 SunPanel，以便浏览器使用 Web Crypto 校验摘要。

## 审核一份投稿

先核对 Issue 发起人、作品仓库、作者、署名与再分发授权。复制作者提供的 [GitHub 文件永久链接](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files)。链接必须指向 40 位提交编号下的 `theme.json`。不能使用可随时更新的分支、带参数的下载地址、私人文件或任意图床。作者的下一次提交不会自动替换已审核的版本。

在本机项目根目录执行以下命令，替换示例链接，审核路径须尚不存在。使用 `.local` 目录可防止把临时审核图误加入 Git。

```sh
mkdir -p .local
node scripts/catalog-share.mjs --review 'https://github.com/OWNER/REPO/blob/COMMIT_SHA/theme.json' .local/review-tide-1
```

- 校验器读取固定提交的清单与图稿，核对必备 48 项、四枚缩略图、文件摘要、图像尺寸及 PNG 结构。只写本机 `preview.html` 和 `entry.json`，不会更改线上目录、创建 Issue 或发布内容。
- 打开 `preview.html` 检查所有图标的辨识度、风格、隐私和授权。不同应用不能用同一枚图凑数。核实后将 `entry.json` 的对象加入主仓库 `market/index.json` 的 `themes` 数组。更新时沿用 ID，确认原作者或已授权接手，递增版本并替换旧条目。不同作者不能冒用内置 ID。
- 执行 `node scripts/catalog-share.mjs --check`，核对差异仅包含预期的目录改动，再由维护者提交到主分支。工作室重新打开市场、联网插件点「刷新市场」即可发现。GitHub 缓存可能导致短暂延迟。撤回时移除条目，或恢复之前通过审核的链接与摘要。

## 浏览与安装

市场卡片只显示名称、四枚预览图及操作。社区卡片进入可见范围时才加载该作者的清单，四张预览均为 64 × 64。作者、分类和应用别名仍能搜索。点开详情或应用才请求该版的 `part-0.json` 等数据文件。按编号分片是为兼容平台 JSON 转发。每枚完整图都是 256 × 256 透明 PNG，内置插件图是 256 × 256 WebP。主索引不保存图片、提示词、密钥或作者的本地导航信息。

插件仅在全部分片的摘要和图像解码均通过后切换，工作室按版本另存，避免覆盖用户修改。摘要绑定主仓库认可的内容，仍需维护者控制主仓库写入权限。断网时保留内置主题。清除浏览器数据后，使用过的社区主题需要重新下载。

## 防止高清原图进入公开包

工作室发布用的小图在 `catalog/icons256/`。六套 SunPanel 风格主题各有 161 个条目，去重后为 955 张。另有 136 张[项目原标](originals.md)和 296 张绿联小图，共 1,387 张。项目原标仅有 256 × 256 版本，公开分发前需逐项确认图稿及商标授权。`catalog/assets/` 是保留在本机的旧双尺寸图库，Git 和 Docker 构建均排除。旧版已生成的源码归档与镜像可能仍含高清图，应使用新目录重建。请勿直接压缩整个工作目录或强行加入忽略的文件。

维护者有新图时可运行 `node scripts/catalog-sync.mjs` 补齐登记过的 256 副本，再运行 `node scripts/catalog.mjs`。在准备公开的干净源码副本中运行 `node scripts/catalog.mjs --public`，检查缺图、大小、哈希和私有目录。详细投稿方法见仓库根目录的 `CONTRIBUTING.md`。

## 项目原标的署名与来源

[项目原标](originals.md)列出每枚图标的来源与使用提示。导出时按原比例缩放并留出透明边距，部分深色图案加了浅色衬底。Claude 和 Dify 的图标来自 [selfh.st icons](https://github.com/selfhst/icons/tree/797625b8ebb238ac5e3945835c53d22eca8205ed)，署名 selfh.st 及各项目贡献者，许可见 [CC BY 4.0](../catalog/logos/selfhst-icons.txt)。Dashboard Icons、1Panel 应用商店和 Lobe Icons 的署名与许可见[来源说明](logos.md#社区图标库)。

下表链接到其他采用 MIT 许可的来源仓库，按对应提交记录版权声明。各项目的商标与图稿使用范围仍需单独核对。

| 应用 | 仓库及许可原文 | 上游版权声明 |
| --- | --- | --- |
| 2048 | [gabrielecirulli/2048](https://github.com/gabrielecirulli/2048/blob/478b6ec346e3787f589e4af751378d06ded4cbbc/LICENSE.txt) | Copyright (c) 2014 Gabriele Cirulli |
| Lucky | [xushier/HD-Icons](https://github.com/xushier/HD-Icons/blob/e6c8f82276665705c61c6d196741c6db954118ec/LICENSE) | Copyright (c) 2022 xushier |
| BiliSync | [amtoaer/bili-sync](https://github.com/amtoaer/bili-sync/blob/c900777e78796653fdfb00421879b6a802d1eedd/License) | Copyright (c) 2024 ᴀᴍᴛᴏᴀᴇʀ |
| CloudSaver | [jiangrui1994/CloudSaver](https://github.com/jiangrui1994/CloudSaver/blob/672cc48ab656973de2675383c966a5336d9de372/LICENSE) | Copyright (c) 2024 CloudSaver |
| Hermes | [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent/blob/28435251c4148f3a2e22ad2e709c46eeb6db6e26/LICENSE) | Copyright (c) 2025 Nous Research |
| Seerr | [seerr-team/seerr](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/LICENSE) | Copyright (c) 2020 sct |
| Docker | [devicons/devicon](https://github.com/devicons/devicon/blob/32fe1d3b3f36ad11f90ab94f7db59738139c2bf6/LICENSE) | Copyright (c) 2015 konpa |
| Sun-Panel | [hslr-s/sun-panel](https://github.com/hslr-s/sun-panel/blob/f3513c6992ebeadca666df240750d555f51b3763/LICENSE) | Copyright (c) 2023 红烧猎人 |
| Nginx Proxy Manager | [NginxProxyManager/nginx-proxy-manager](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/ed29cccd26422e5cc7118251f87d707737ba856f/LICENSE) | Copyright (c) 2017 |
| Uptime Kuma | [louislam/uptime-kuma](https://github.com/louislam/uptime-kuma/blob/428b5080dc39d20b55eb9655aad92dbc93969740/LICENSE) | Copyright (c) 2021 Louis Lam |

## 上线前检查

`npm run check -- --ui` 会在本机检查离线插件、模拟仓库、工作室与已配对窗口。另在实际公开仓库用非维护者账号验证投稿、订阅通知、审核、真实网络下载、作者仓库不可达、升级和撤回。模拟测试不会联系 GitHub。
