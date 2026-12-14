# Icon-themes · 商店发布资料

- 开发者为 Sunny，标识为 `sunny`。应用 ID 为 `sunny-icon-themes`，版本为 `1.5.0`。
- 只提交[标准版安装包](https://github.com/xudong7587/Icon-themes/releases/download/v1.2.0/sunny-icon-themes-1.5.0.zip)审核。分类为美化，免费，无应用内购买。商店版本通过审核后才会上架。

## 应用简介

在 Sun-Panel 里直接换图标，无需另装 Docker 容器。添加 Icon-themes 小部件，按卡片名称匹配。没有合适的图标时，输入「音乐播放器」等关键词，手动选用同主题的相似图标。新建或编辑项目时，在「本地上传」旁点「从 Icon-themes 获取」，按名称或功能搜索。选中并保存后，切换主题会沿用所选项目。设置中可选 GitHub 主题库或自己的工作室。

## 权限和数据

联网版使用 `network` 权限访问 `raw.githubusercontent.com`，读取已审核的市场清单、预览和用户所选主题的图稿。仅离线版不申请该权限。提交商店前须核对所选安装包和权限说明。

使用平台窗口展示插件。独立模式按已选项目或显示名称匹配普通链接卡片，应用可撤销的样式。使用平台提供的用户级本地缓存保存选择，手动匹配只在当前浏览器记录用户选过的卡片名、分组名和图标标识，不记录地址，不向 GitHub 上传导航数据。原生编辑器的「从 Icon-themes 获取」会将选中的 256 像素图片和项目标识回填到图像地址，由用户在 Sun-Panel 保存。申请 `iframe` 权限供用户主动连接其自托管工作室。配对需要管理员核对配对码并授权，可在连接设置取消。

## 使用说明

已在 Sun-Panel 2.0.2 上测试。独立模式无需注册或填写地址。可选的服务器写回功能需在工作室中挂载已备份的 Sun-Panel V2 数据库和上传目录，配置目标用户的 OpenAPI Token。详情见[插件说明](plugin.md)。

## 商店图集

![Macos](preview/standard-applied.png)

![拟物](preview/standard-realism.png)

![iOS4](preview/standard-ios4.png)

![主题选择](preview/standard.png)

![主题市场](preview/standard-market.png)

## 版本说明

- 新增「项目原标」，保留公开项目熟悉的标志和品牌色。
- 添加或编辑项目时可直接搜图。例如为「反代」选用 Lucky，切换主题时会显示对应主题的 Lucky。
- 点击任一主题预览图标，全屏查看整套图标。预载内置主题预览并复用最近浏览的图标，未全屏时点击外侧即可关闭面板。

提交版本时勾选「包含 iframe」和「会修改导航页布局」，便于安装者了解嵌入工作室以及修改图标样式的行为。
