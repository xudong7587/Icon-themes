# 参与主题共建

主题市场接受 SunPanel 主题。你可以给已有主题补一枚图标、补充一个名称别名，也可以投稿整套新设计。绿联主题随工作室提供，暂不进入市场。

作者自己保存作品，主项目只收录审核通过的清单链接。普通安装者不需要 GitHub 账号。作者可使用独立公开仓库或模板 fork，无需把仓库令牌交给工作室。

## 功能标签

[标准应用表](catalog/keywords.json) 的 161 项均有中英文功能标签。主题使用标准 key 后自动继承标签，作者无需重复提交。新增标准项时请依据名称和[补充说明](catalog/suggestions.json)填写 `tags`，第一项写核心用途，其后补充常见功能和搜索词。别名只写确切同名应用，勿把「视频播放器」等类别当作自动匹配的别名。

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

## 161 项补图清单

[图标说明](catalog/suggestions.json) 通过 `key` 关联关键词表。每项有一个分类、最长 300 字的补充说明和批次号。批次 0 对应最初的 67 项，批次 1 至 4 依次建议补 24、9、28、33 项。工作室依据每套主题实际保存的图稿判断缺口。补图顺序可以调整，新增说明不会给主题创建占位图。投稿时用已登记的标识即可。

六套 SunPanel 风格主题各有 161 枚图标。[项目原标](docs/originals.md)收录 136 个公开项目，覆盖全部 48 个必备应用。为原标补图时请附可核验的上游来源和[署名及许可说明](docs/market-plan.md#项目原标的署名与来源)，只提交 256 × 256 的 PNG。

投稿新主题需覆盖标准应用表中的 48 个必备应用，其余 113 项可按需要绘制。「主题工作室」使用 `icon-themes`，属于第四批选填项。

## 从工作室导出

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

## 发起投稿

在 GitHub 打开 `theme.json` 后按 **Y**，复制带 40 位提交编号的[永久链接](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files)。仓库根目录可直接使用，也可放到最多五层的子目录，每层使用英文字母、数字、下划线或连字符。

打开「主题市场 → 投稿主题」，粘贴链接，点「去 GitHub 确认」。在 GitHub 补充图稿来源、授权范围和更新内容，再点击创建 Issue。官方投稿会预填 `@xudong7587`，确认创建 Issue 后由 GitHub 通知维护者。工作室不代发，不索取访问令牌。若工作室未配置主仓库，可在项目的 Issues 页面直接附上永久链接。

审核通过后，主仓库只登记当前版本的元数据、链接和摘要。今后再补图时保留原 ID，提高 `--version`，提交新版本后重新报审。请保持已发布版本可公开读取。维护者参见[审核及分发说明](docs/market-plan.md)。

## 只想补一枚图或别名

单图投稿不要求完成整套，例子只导出 `immich.png`，上限为 256 × 256。先确认应用标识和目标主题，再把文件发给该主题的作者，由作者整合进下一版。

```sh
docker compose exec -T studio node scripts/catalog-export.mjs --market \
  --theme 7 --item 88 --key immich --out /data/share-immich
docker compose cp studio:/data/share-immich ../share-immich
```

若只是多一种叫法，在 [关键词表](catalog/keywords.json) 对应的 `aliases` 中补充通用名称。全新应用应先通过主仓库贡献新的关键词和[说明](catalog/suggestions.json)，新应用默认选填。不要公开私有站点地址、参考图、会话、提示词、密钥、原图库或数据库。

## 本机验证

```sh
node scripts/catalog-share.mjs --check
node --test tests/catalog.test.mjs tests/catalog-public.test.mjs tests/export.test.mjs tests/market-library.test.mjs
npm --prefix widget run test:market
```
