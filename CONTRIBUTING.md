# 参与 SunPanel 图标开发

**发布整套主题**　请在工作室 1.4.3 的「我的主题 → SunPanel」中点「提交到主题市场」。填写作者资料、作品名和简介，核对公开图标及授权，输入图片算式答案。无需创建 GitHub 仓库。替换也需要验证，每个 IP 和普通账号每周各限 3 次。详见[投稿指南](docs/authors.md)。

想先做一枚图，可以从下表选一条路径。已有画稿可以直接使用，不要求安装工作室或接入图片服务。需要生成时，请看[提示词体系与六套风格模板](docs/prompts.md)。绿联主题随工作室提供，暂不进入市场。

| 想做什么 | 要准备什么 | 交到哪里 |
| --- | --- | --- |
| 改善匹配 | 应用标识、确切别名或功能标签。新应用再补用途与图形建议 | 在主仓库提 Pull Request，修改[应用表](catalog/keywords.json)和相应的[说明](catalog/suggestions.json) |
| 补一枚默认图或备选图 | 目标主题、应用标识、用途、透明 PNG、亮暗预览、来源和许可 | [交给原主题作者](#只想补一枚图或别名)，内置图可在[项目 Issues](https://github.com/xudong7587/Icon-themes/issues/new)提交 |
| 发布新社区主题 | [48 项必备图稿](#新主题至少覆盖这-48-项)、署名、头像和介绍 | [直接从工作室提交](docs/authors.md) |
| 使用旧版 GitHub 市场 | 清单和分片 | [从工作室导出](#从工作室导出)或[用已有 PNG 打包](#用已有-png-打包)，在作者仓库发布后[申请审核](#发起投稿) |

## 图标如何匹配

例如 `sun-macos` 和 `sun-frosted` 各有一张 `gitea`。主题 ID 区分画风，应用标识 `key` 区分项目。点「从 Icon-themes 获取」并在 Sun-Panel 保存后，图片地址会携带所选标识。即使把卡片改名为「我的仓库」，换主题时也能按 `gitea` 找图。新主题缺图时仍保留已保存的图片。

内置主题的[清单](catalog/themes)按应用标识引用默认 PNG 的内容摘要。打包时，微应用把默认图转成 WebP，再按[备选索引](widget/alternatives.json)将同一项目的其他画法放在一起。自动匹配使用默认图，手选的备选另记图稿摘要。社区清单中每个应用只有一张图，不能把备选当成新应用重复登记。

**先在自己的工作室试图。** 在内置主题中选好候选图并保存，已连接的微应用会按主题和应用标识[同步改过的正选](docs/plugin.md#自动同步当前主题)，手选备选保持不变。另存为新主题会保留两套图。工作室里的修改只对连接它的设备生效，想让其他人也能使用，请按上表投稿。

## 制作和验收

1. 在工作室「图标生成 → SunPanel 图标 → 匹配新图标」填写名称和功能，选择缺图的主题。已有图可在「我的主题」中编辑，点对应行的「生成三张」。先挑一枚检查，满意后再保存，试稿可「保存为新主题」。
2. 三联图按水平方向等分三格，逐格检查透明通道。去掉相邻残片、浅色底和轮廓外的光晕。保留杯柄孔洞、标志负空间、玻璃内部的半透明层。不要直接套用圆角蒙版处理异形物件。
3. 内置图将可见主体等比缩放到长边 240 像素，放在 256 × 256 透明画布中央，长边方向两端各留 8 像素。工作室投稿使用 256 和 64 像素的静态 WebP，服务端会解码、重新编码并生成预览。旧版 GitHub 市场接受 256 × 256 的 8 位 RGBA PNG，非隔行，只含 `IHDR`、`IDAT`、`IEND` 块，每张最多 288 KiB。
4. 在白底和近黑底分别看 256 像素原图与 32 像素小图，和同套其他图并排核对视觉大小。每张备选也要检查。若有测试实例，再试按名称、别名和功能搜索，选图保存，改名，换主题并切回。

## 功能标签

[标准应用表](catalog/keywords.json) 的 162 项均有中英文功能标签。主题使用标准 key 后自动继承标签，作者无需重复提交。新增标准项时请依据名称和[补充说明](catalog/suggestions.json)填写 `tags`，第一项写核心用途，其后补充常见功能和搜索词。别名只写确切同名应用，勿把「视频播放器」等类别当作自动匹配的别名。

运行 `node scripts/catalog.mjs` 校验。每个标准项都需要 1–16 个有效且不重复的功能标签，以下 48 个标识不能删除、降级或被其他应用替代。

## 新主题至少覆盖这 48 项

整套投稿须同时包含下表两列中的应用。每个必备应用都要有独立图稿，可以多画，不能用别名、重复贴图或其他选填应用抵数。运行 `node scripts/catalog.mjs --required` 可以查看所有必备标识及显示名称。

| 用途 | 原有 24 项 | 新增 24 项 |
| --- | --- | --- |
| 影音、音乐与阅读 | `emby` · `jellyfin` · `navidrome` · `moviepilot` · `komga` | `plex` · `audiobookshelf` · `sonarr` · `radarr` · `prowlarr` · `seerr` |
| 下载与文件同步 | `webdav` · `filebrowser` · `openlist` | `qbittorrent` · `transmission` · `syncthing` |
| 网盘、相册与文档 | `quark` · `baidu` · `photoview` | `immich` · `nextcloud` · `paperless-ngx` · `115-drive` · `aliyun-drive` |
| 网络与监控 | `openwrt` · `lucky` | `ddns-go` · `nginx-proxy-manager` · `adguard-home` · `uptime-kuma` |
| 系统、容器与账号 | `fnos` · `1panel` · `bitwarden` | `docker` · `portainer` · `synology-dsm` · `vaultwarden` |
| AI 助手 | `deepseek` · `kimi` · `gemini` · `chatgpt` | — |
| 社区、导航与家居 | `zhihu` · `halo` · `brave` · `github` | `sun-panel` · `home-assistant` |

[关键词表](catalog/keywords.json) 中的 `required` 标记决定整套投稿的必备集合。旧版内置主题可逐枚补图，导入旧稿时仍须保留最初的 24 个必备应用。给已有主题补图时，只需提交新增的图稿。社区新主题不能使用内置主题的 ID 或声明为内置。工作室本地制作和使用主题不受投稿数量限制。

## 162 项补图清单

[图标说明](catalog/suggestions.json) 通过 `key` 关联关键词表。每项有一个分类、最长 300 字的补充说明和批次号。批次 0 对应最初的 67 项，批次 1 至 4 依次建议补 24、9、28、34 项。工作室依据每套主题实际保存的图稿判断缺口。补图顺序可以调整，新增说明不会给主题创建占位图。投稿时用已登记的标识即可。

六套 SunPanel 风格主题各有 162 枚图标。[项目原标](docs/originals.md)收录 137 个公开项目，覆盖全部 48 个必备应用。为原标补图时请附可核验的上游来源和[署名及许可说明](docs/market-plan.md#项目原标的署名与来源)，只提交 256 × 256 的 PNG。

投稿新主题需覆盖标准应用表中的 48 个必备应用，其余 114 项可按需要绘制。「主题工作室」使用 `icon-themes`，属于第四批选填项。

## 从工作室导出

以下导出、PNG 打包及 GitHub 投稿步骤只用于旧版 GitHub 市场。

每位作者都可以使用自己的 GitHub 仓库。已收录主题会按仓库所有者自动归入[独立作者页](docs/authors.md)。导出整套主题时可加 `--bio "一句公开介绍"`，再将生成的 `author.json` 和主题清单放在一起。

在自己的 Compose 项目目录执行。下面用主题 7 和图标 88 举例，请先查询本机编号。

```sh
docker compose exec -T studio node scripts/catalog-export.mjs --list
docker compose exec -T studio node scripts/catalog-export.mjs --theme 7 --list
docker compose exec -T studio node scripts/catalog-export.mjs --market \
  --theme 7 --out /data/share-tide-1 --id sun-tide --name 潮汐 \
  --author 公开署名 --category 玻璃 --version 1
docker compose cp studio:/data/share-tide-1 ../share-tide-1
```

每次使用一个新目录。请检查图标、公开名称、署名和授权，再将输出目录中的 `theme.json` 和全部 `part-*.json` 一起提交到自己的公开仓库。整套导出只读 256 × 256 PNG，生成四张 64 × 64 预览，未登记的私人应用不会上传。缺少必备图标、重名或图稿损坏时先按提示修正。旧双尺寸导出和 `catalog-pack.mjs` 仅供维护者本地整理，禁止将包含原图的备份用作公开投稿。

## 用已有 PNG 打包

手绘或用其他工具做完整套后，可以直接调用工作室的打包函数。在源码根目录用 Node.js 24 执行 `npm ci`。将要发布的文件放在 `.local/tide-png/`，文件名必须是标准标识加 `.png`，例如 `emby.png`。替换示例中的主题 ID、名称、署名、分类和版本号，选择尚不存在的输出目录。

```sh
node --input-type=module <<'JS'
import {readdirSync, readFileSync} from 'node:fs'
import {writeTheme} from './scripts/catalog-share.mjs'
const dir = '.local/tide-png'
const icons = readdirSync(dir).filter(file => file.endsWith('.png')).sort()
  .map(file => ({key: file.slice(0, -4), bytes: readFileSync(dir + '/' + file)}))
writeTheme('.local/share-tide-1', {
  id: 'sun-tide', name: '潮汐', author: '公开署名', category: '玻璃', version: 1
}, icons)
JS
```

该命令只在本机生成文件，按名称排序后的前四张会用作预览。确认没有私人图稿，公开仓库只放 `.local/share-tide-1/` 中的清单和分片以及必要的署名、许可说明。使用自己的主题 ID，勿占用已收录的社区或内置 ID。

## 发起投稿

在 GitHub 打开 `theme.json` 后按 **Y**，复制带 40 位提交编号的[永久链接](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files)。仓库根目录可直接使用，也可放到最多五层的子目录，每层使用英文字母、数字、下划线或连字符。

打开「主题市场 → 投稿主题」，粘贴链接，点「去 GitHub 确认」。在 GitHub 补充图稿来源、授权范围和更新内容，再点击创建 Issue。官方投稿会预填 `@xudong7587`，确认创建 Issue 后由 GitHub 通知维护者。工作室不代发，不索取访问令牌。若工作室未配置主仓库，可在项目的 Issues 页面直接附上永久链接。

审核通过后，主仓库只登记当前版本的元数据、链接和摘要。今后再补图时保留原 ID，提高 `--version`，提交新版本后重新报审。请保持已发布版本可公开读取。维护者参见[审核及分发说明](docs/market-plan.md)。

## 只想补一枚图或别名

单图投稿不要求完成整套。已有符合规格的 PNG 可以直接交稿。若在工作室制作，先用[导出命令](#从工作室导出)里的两条 `--list` 核对编号。下例只导出 `immich.png`。这里的 `--key` 由你指定，务必确认它与所选图稿对应。

```sh
docker compose exec -T studio node scripts/catalog-export.mjs --market \
  --theme 7 --item 88 --key immich --out /data/share-immich
docker compose cp studio:/data/share-immich ../share-immich
```

交稿时可以这样写，并附上 PNG 和深浅两张预览。

> 我为 Macos（`sun-macos`）绘制了一枚 Gitea（`gitea`）备选图。请保留当前默认图。图稿来源为［作品链接］，署名为［公开署名］，允许再分发的依据是［许可或授权说明］。

若只是多一种叫法，在[关键词表](catalog/keywords.json)对应的 `aliases` 中补充通用名称。全新应用应先通过主仓库贡献新的关键词和[说明](catalog/suggestions.json)，新应用默认选填。不要公开私有站点地址、参考图、会话、私人提示词、密钥、原图库或数据库。

## 本机验证

```sh
node scripts/catalog-share.mjs --check
node --test tests/catalog.test.mjs tests/catalog-public.test.mjs tests/export.test.mjs tests/market-library.test.mjs
npm --prefix widget run test:market
```
