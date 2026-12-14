# Icon-themes 1.5.0 · Sun-Panel 插件

已有 Sun-Panel V2 就能直接换图标。插件内置六套风格主题，每套 161 枚图标。另有[项目原标](originals.md)，收录 136 个公开项目，覆盖全部 48 个必备应用。**无需额外安装 Docker 容器，无需 Token、图片 API Key 或工作室账号。** 绿联主题不包含在微应用中。

![在 Sun-Panel 选择内置主题](preview/standard.png)

## 安装和使用

从 [GitHub v1.2.0](https://github.com/xudong7587/Icon-themes/releases/tag/v1.2.0) 下载下表中的一个插件包，也可按[打包说明](#维护者打包与上架)从对应源码构建。发行包可读取[官方目录](../market/index.json)。仅使用内置主题可以离线运行。浏览社区市场时，Sun-Panel 所在主机需能访问 `raw.githubusercontent.com`，浏览器请使用 HTTPS 或本机回环地址。

| 选择一个安装包 | 使用方式 |
| --- | --- |
| [sunny-icon-themes-1.5.0.zip](https://github.com/xudong7587/Icon-themes/releases/download/v1.2.0/sunny-icon-themes-1.5.0.zip) | 标准版，点击带画笔的调色板小部件打开平台窗口。商店应用 ID 为 `sunny-icon-themes`。 |
| [sunny-icon-themes-dock-1.5.0.zip](https://github.com/xudong7587/Icon-themes/releases/download/v1.2.0/sunny-icon-themes-dock-1.5.0.zip) | 悬浮版，仅供本地安装。添加小部件后点右下角调色板按钮。 |

1. **本地安装**。在 Sun-Panel 2.0.2 打开「微应用管理 → 开发者模式 → 本地安装」，上传一个来源可信的完整插件 ZIP，点击「确定安装」。无需解压。标准版通过审核并公开上架后，也可以在[微应用商店](https://appstore.sun-panel.top/)搜索 `Icon-themes`，核对开发者 `Sunny` 与应用 ID 后安装。
2. **添加入口**。刷新主页，在分组工具栏选择「添加小部件」，添加 Icon-themes。建议放在常用页面并保留小部件。两版选择其一即可，避免两种显示效果叠加。
3. **选择主题**。打开插件，点击喜欢的主题旁的「应用」。插件优先使用在卡片中保存的项目标识，其余普通链接按显示名称和别名匹配图标。全角和半角、大小写、普通空格及常见分隔符会自动统一。页面会显示实际匹配数量，未匹配的卡片及其他微应用保持原样。
4. **预览和切换**。点主题卡片、标题或任一预览图标，直接全屏浏览该主题。点「返回」或按 Esc 回到原来的位置。面板未全屏时，拖动左边缘可调宽度，点击面板外侧可关闭。右上角小店按钮进入主题市场，支持按风格、作者、应用或别名查找。独立模式下，在详情页点击单个图标可下载内置 WebP 或社区 PNG。
5. **恢复原图**。点「恢复原图」即可取消本地效果。移除最后一个小部件也会移除页面效果。恢复后仍会记住在插件内补选的项目，可再次应用主题后在「调整匹配」中逐项撤销。切换到另一台设备或浏览器时可独立选择主题。

![独立模式的主题市场](preview/standard-market.png)

小部件载入后默认分批预载每套内置主题的前 24 枚预览，浏览器开启省流量模式时跳过。当前页面会复用最近打开的一套内置主题图标。配对工作室 1.2.0 后，浏览器还可按配对会话和主题版本缓存 96 像素预览，最长使用 24 小时，总量上限约 32 MiB。主题更新后会重新加载。

### 选择主题来源

打开右上角「设置」，在「GitHub 主题库」和「自己的工作室」之间切换。联网版默认选用 GitHub，先显示内置主题，点「主题市场」或「使用 GitHub 主题库」才访问审核目录。离线版提供「内置主题」和「自己的工作室」。选择自己的工作室后，填入容器的浏览器访问地址，点击「连接」并完成配对。下次打开会沿用上次的选择。

工作室在 6 秒内没有回应，插件会临时显示内置主题，联网版也可打开 GitHub 市场。可直接「重试连接」，或在设置中长期切换来源。切换来源会保留配对。要撤销授权，请先连接工作室并点「取消配对」。

### 应用主题时补选图标

遇到未匹配卡片时，选择具体的导航卡片，输入功能、别名或近似名称，或直接点「音乐播放器」「视频播放器」「搜索」「数据库管理」「网络服务」。例如将电台配成 Navidrome。推荐只取本主题已有图标，点选后才生效。切换到同样有 Navidrome 的主题时，电台会沿用该项目的对应图标。点「稍后」可跳过，之后从「待匹配」或「调整匹配」重新进入。

想画一枚新图标时，点「不想凑合？安装 Docker 自己设计」可打开[工作室安装说明](../README.md#从源码安装)。也可点「复制提示词」，按当前主题、卡片名和关键词组成单枚图标的说明。浏览器拒绝剪贴板权限时可以手动复制。提示词在本地拼接，不读取作者的私有创作记录，不会自动调用生成服务。

### 从 Icon-themes 获取

1. 在 Sun-Panel 2.0.2 新建或编辑普通链接，选择「图标风格 → 图片」。点击「图像地址」一行中「本地上传」右侧的「从 Icon-themes 获取」。此时标题可以留空。
2. 弹窗优先打开当前使用的主题。有标题时会按名称推荐，也可以输入名称、别名或功能模糊搜索。例如搜索「反代」，点选 Lucky。切换弹窗中的主题会保留搜索词。
3. 选中的 256 × 256 图片和项目标识会填入图像地址。在原窗口补齐项目信息，点击 Sun-Panel 的「保存」才会更改卡片。取消添加或编辑不会留下新匹配。

这张卡片会记住 Lucky。即使以后改名或隐藏标题，从 iOS4 切到 Macos 也会换成 Macos 的 Lucky。若目标主题缺少 Lucky，仍展示卡片原来保存的图片。移除插件或点「恢复原图」也能看到已保存的图片。想更换绑定的项目，请再次编辑并选图。使用工作室 1.2.0 写回 Sun-Panel 时，工作室也会按保存的标准应用标识匹配图标。

旧版 1.4.0 从原生编辑窗口保存的图片没有项目标识。在新版中重新选一次并保存，即可在切换主题时沿用所选项目。

### 同一组卡片的三种效果

![Macos 主题](preview/standard-applied.png)

![拟物主题](preview/standard-realism.png)

![iOS4 主题](preview/standard-ios4.png)

### 本地模式的范围

在插件里点击「应用」时，只在当前账号和浏览器记录选择，在页面上为匹配到的普通链接图标添加样式。原始图片、卡片链接、名称和服务器数据库都保持原样。关闭窗口、刷新或重新打开页面后，只要小部件已加载，便会重新应用。若浏览器限制保存偏好，效果可能只维持到本次页面关闭。

离线版只展示随包主题。联网版按维护者配置从公开主仓库获取社区目录，显示主题名称与四枚预览。打开详情或应用后才下载 256 × 256 图标，先核对 SHA-256 再切换。当前应用的社区主题会尝试保存到当前账号的本地缓存。清除缓存后需要重新下载。作者撤下文件时，新用户可能无法安装。见[社区市场维护者指南](market-plan.md)。

独立模式不会加载工作室页面。在插件「待匹配」中补选的项目按当前账号、分组名和卡片名保存在本机，跨主题共用。同组同名卡片共用选择，改名或移动分组后可重新选择。要让同名卡片分别记住不同项目，请在 Sun-Panel 原生编辑窗口逐张选图保存。插件不会读取卡片链接或向 GitHub 发送导航内容、关键词和私有主题。标题隐藏且页面没有可读名称时，可从原生编辑窗口选图。如果宿主改变表单或导航页结构，新增按钮及自动匹配可能不可用。

[官方开发规范](https://doc.sun-panel.top/zh_cn/micro_app_dev/index.html)要求小部件浮层留在卡片内。标准版通过[平台窗口 API](https://doc.sun-panel.top/zh_cn/micro_app_dev/api.html)打开面板。悬浮版单独提供，找不到适用的工具栏时会保留普通小部件。两版的本地换图均依赖 Sun-Panel 2.0.2 的卡片页面结构。

## 可选功能 · 连接工作室

想生成新图标、编辑主题、检查缺图或写回服务器时，再部署[图标主题工作室](../README.md)。建议配合工作室 1.2.0 使用全屏预览和缓存。在工作室 1.1.7 及以上可选「本机应用」，只将所选主题的名称和 256 像素图标交给当前 Sun-Panel 页面，并尝试缓存到当前账号的浏览器中。支持最多 512 枚和 64 MiB。点击「查看与匹配」可调整。只有「写入 SunPanel」会批量更新服务器。

需要将图标写入服务器、让其他浏览器也能看到时，先备份 SunPanel V2 配置、SQLite 数据库和上传文件。写回要求工作室能访问同一个 SunPanel 实例的数据库和上传目录。只制作和下载图标可以省略这两个目录。

在工作室项目根目录复制 `.env.example` 为 `.env`。以下示例假设两个服务已分别通过反向代理提供 HTTPS。将示例地址换成浏览器实际使用的协议、主机名和端口，使用独立来源，不加子路径。

```dotenv
PUBLIC_ORIGIN=https://studio.example.com
SUNPANEL_WIDGET_ORIGIN=https://panel.example.com
SUN_CONF_DIR=/path/to/sun-panel/conf
```

如果同时使用内外网入口，可以在 `SUNPANEL_WIDGET_PUBLIC_ORIGIN` 设置第二个 SunPanel 来源。HTTPS 导航页需要 HTTPS 工作室。工作室的反向代理需要保留请求来源，并允许已配置的 SunPanel 来源嵌入 `/widget`。不要放开整个工作室的嵌入限制。

确认 `SUN_CONF_DIR` 下已有 `database/database.db`、`uploads`，另行创建 `uploads/sunny-icons`。工作室进程需要读写数据库和图标子目录的权限。进入工作室项目目录运行

```sh
docker compose -f compose.yaml -f compose.sunpanel.yaml up -d --build
```

在工作室的「系统设置 → SunPanel 连接」填写同一实例的根地址和目标用户的 OpenAPI Token，保存并刷新应用列表。应用只会修改该 Token 对应用户的匹配链接卡片。对于缺少映射的图标，可从提示进入「匹配新图标」。

1. 打开小部件或调色板按钮，点击「设置 → 自己的工作室」，填写上面的 **工作室地址**，例如 `https://studio.example.com`。插件不会连接到作者的服务器。
2. 点击「连接主题工作室」。浏览器打开工作室授权页。需要时先用工作室管理员密码登录。核对两边显示的八位配对码完全一致，再点「允许连接」。配对码三分钟内有效。回到 SunPanel 等待列表出现。

3. 在已连接面板中可以安装和应用工作室的 SunPanel 主题。点击省略号打开完整工作室，缺图时可前往「匹配新图标」。标准版写回后按提示刷新导航页，悬浮版有变更时自动刷新。取消配对会撤销授权，不撤销已写入服务器的图标。

工作室提供 161 项可编辑的图标说明。可以先进入「图标生成 → 匹配新图标 → 补图清单」，查找应用，预填说明并为已有主题生成候选。保存后要让其他独立插件也收到你的设计，请按[共建说明](../CONTRIBUTING.md)投稿，由维护者审核并加入目录。

若提示拒绝连接或工作室未响应，先独立访问工作室地址排查证书和网络，再检查 `PUBLIC_ORIGIN`、SunPanel 来源、反向代理附加的 `X-Frame-Options` 和 `frame-ancestors`。修改环境变量后使用同一组 Compose 文件重新创建工作室容器。

标准版实测截图见[主题面板](preview/standard.png)和[主题市场](preview/standard-market.png)。

## 维护者打包与上架

在仓库根目录安装主项目依赖，再执行

```sh
npm ci --prefix widget
npm --prefix widget test
npm --prefix widget exec -- playwright install chromium
npm --prefix widget run test:standalone
npm --prefix widget run test:editor
npm --prefix widget run test:market
npm --prefix widget run test:ui
```

发布联网插件时运行 `MARKET_REPO=xudong7587/Icon-themes npm --prefix widget run pack`，产物在 `widget/packages/online/`。离线插件使用 `npm --prefix widget run pack`，产物在 `widget/packages/`。构建时使用 sharp，将图稿按内容去重并编码为 256 × 256 WebP。

浏览器测试使用模拟的 SunPanel 窗口 API 和普通卡片。`test:standalone` 不启动工作室，只放行本机测试宿主页面和对应 ZIP 的静态资源，逐枚解码并验证应用、刷新和恢复。复查已交付的两个联网 ZIP 时，在相同版本源码下执行 `MARKET_REPO=xudong7587/Icon-themes npm --prefix widget run test:standalone -- "/已交付插件的绝对目录"`，无需重新打包。这项测试会阻断外网并检查全部内置主题。检查纯离线包时去掉环境变量。执行 `npm --prefix widget run test:editor` 可检查原生表单选图、保存、取消及跨主题匹配。`test:market` 用测试目录验证四图预览、下载、拒绝损坏内容和离线重开。`test:ui` 另开临时工作室和 SQLite 数据库测试配对。发布前还需在目标 SunPanel 版本上实测安装、授权、升级和卸载。

依据[官方打包发布流程](https://doc.sun-panel.top/zh_cn/micro_app_dev/publish.html)，维护者注册开发者，使用测试实例验证后，从[微应用商店](https://appstore.sun-panel.top/)提交**标准版 ZIP**审核。商店说明应区分本地显示与可选的工作室连接，附安装说明及不含私有数据的截图。[官方权限声明](https://doc.sun-panel.top/zh_cn/micro_app_dev/permission.html)要求声明 `iframe`，两个包均已声明。启用联网市场的包还须声明 `network` 并仅放行 `raw.githubusercontent.com`，打包命令见[社区市场维护者指南](market-plan.md)。只上传插件 ZIP，勿上传环境变量文件、数据库、密钥或带个人地址的配置。商店审核发布后，再用普通用户身份搜索应用并核对版本。

工作室 1.1.9 起，「写入 SunPanel」会复用旧版主题的小图。缺少小图时，工作室会从已有 PNG 在本地生成 256 × 256 小图，无需先在工作室应用主题，也不会请求绘图服务。原图损坏时会显示需要处理的图标名称，修好后再试即可。
