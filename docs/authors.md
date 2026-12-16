# 发布你的 SunPanel 主题

在自己的 GitHub 公开仓库维护主题。作品经收录后，用户可以在工作室或微应用的「主题市场」里点署名，进入你的专页。页面显示简介、仓库和已收录的主题。新用户能预览、搜索和应用作品，不需要访问作者的工作室。

## 导出作品

在工作室里保存主题后，从 Compose 项目目录执行以下命令。将示例中的编号、名称、标识和署名换成自己的内容。完整主题需覆盖 [48 个必备应用](../CONTRIBUTING.md#新主题至少覆盖这-48-项)。

```sh
docker compose exec -T studio node scripts/catalog-export.mjs --list
docker compose exec -T studio node scripts/catalog-export.mjs --market \
  --theme 7 --out /data/tide-v1 --id sun-tide --name 潮汐 \
  --author 拾光 --category 玻璃 --version 1 --bio "为日常工具绘制柔和的玻璃图标。"
docker compose cp studio:/data/tide-v1 ./tide-v1
```

`--bio` 可省略。简介只接受 160 字以内的公开纯文本。旧版主题也可以在 `theme.json` 同一目录放置名为 `author.json` 的文件。

```json
{"schema":1,"bio":"为日常工具绘制柔和的玻璃图标。"}
```

## 用自己的仓库投稿

1. 新建自己的公开仓库，或使用自己 Fork 的仓库中的作品分支。每套作品单独放一个目录，保留 `theme.json`、所有 `part-*.json`、可选的 `author.json`，并注明图稿来源和许可。检查文件后再公开。请勿提交数据卷、工作室数据库、登录凭据、卡片或原图备份。
2. 在 GitHub 打开本次提交的 `theme.json`，按 **Y** 复制含 40 位提交编号的永久链接。
3. 在工作室打开「主题市场 → 投稿主题」，粘贴链接并到 GitHub 确认创建 Issue。可附上作品预览和许可。个人图库仍可独立使用。
4. 收录后点市场里的作者署名。工作室还支持在自己的访问地址后加 `#market&author=github用户名` 直接打开该作者的页面。

专页以 GitHub 仓库所有者为准。同一账号的多个仓库会归到一个页面。同名的不同账号各有独立页面。使用组织仓库时，作品归在该组织名下。简介取自点开的作品所在目录，建议各套使用同一份介绍。页面由工作室和微应用直接显示，不需要托管网页或提供访问密钥。

## 更新作品

保留主题标识，递增版本号，提交到自己的仓库后发送新的永久链接。收到审核通过的新版本前，用户继续使用已收录版本。官方目录登记主题和摘要，图片仍由你的仓库提供。第三方主题不会替换官方默认图库。
