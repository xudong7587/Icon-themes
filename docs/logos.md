# Logo 参考图来源与使用范围

本站提供的汇总和来源信息便于核对应用标志。图标库的许可指向各自仓库的授权声明。第三方图稿、品牌规范和商标需另行核实。来源字段仅描述获取位置，不代表厂商认可、授权再创作、许可第三方公开分发或授权用于生成模型。

## 社区图标库

本地预览使用原始 PNG 文件，未重绘。逐项来源文件和 SHA-256 见 [Logo 清单](../catalog/logos/index.json)。

- [Dashboard Icons](https://github.com/homarr-labs/dashboard-icons/tree/a3b1928ca23eb004d33577c7473474aeb0d58bef) 图标库，收录 76 枚。仓库许可见 [Apache-2.0](../catalog/logos/homarr-labs-dashboard-icons.txt)。
- [selfh.st icons](https://github.com/selfhst/icons/tree/797625b8ebb238ac5e3945835c53d22eca8205ed) 图标库，收录 4 枚。仓库许可见 [CC-BY-4.0](../catalog/logos/selfhst-icons.txt)。
- [1Panel 应用商店](https://github.com/1Panel-dev/appstore/tree/4cdb58e43a2c082ff1ee4f96e80912152ca17fdf) 图标库，收录 3 枚。仓库许可见 [GPL-3.0](../catalog/logos/1Panel-dev-appstore.txt)。
- [Lobe Icons](https://github.com/lobehub/lobe-icons/tree/c71762f85b4eb965f369de91a1063cd5cebbd623) 图标库，收录 4 枚。仓库许可见 [MIT](../catalog/logos/lobehub-lobe-icons.txt)。

Dashboard Icons 上游署名为 Copyright (c) 2024 Bjorn Lammers, Meier Lukas, Thomas Camlong and Homarr Labs。selfh.st icons 署名 selfh.st 及各项目贡献者，原始图标未修改。Lobe Icons 上游署名为 Copyright (c) 2023 LobeHub。1Panel 应用商店由 1Panel 项目及贡献者维护。

## 官方仓库与网站

当前自用部署包含 120 枚，其中 20 枚来自上游项目仓库或品牌页面，13 枚来自项目或厂商网站。其余 87 枚来自上面的社区库。48 个投稿必备应用都能直接选到图，第 1 至 4 批的 94 项中有 92 项配有参考图。DPanel 和主题工作室可手动选择有权使用的参考图，或按文字设计。其他未收录的个人服务可直接自定义。

清单的 page 是来源页，url 是源文件地址，sha256 是使用的 PNG 摘要。115 网盘取出 ICO 内嵌 PNG，百度网盘、123 云盘和网易云音乐按原像素从 ICO 封装为 PNG，sourceSha256 记录这些 ICO 的原始摘要。UGOS Pro 和 QTS 分别使用绿联官网设备图和 QNAP 官网品牌标志。

使用前请核对对应项目的品牌规范。公开源码只包含来源记录、许可说明与准备脚本。缓存的 PNG 仅用于自用部署，准备再分发镜像时请单独核对素材权利和署名。运行 `npm run logos` 可根据索引准备本地缓存。工作室运行时不会访问图标站点，图片请求仅从当前工作室读取已核验的本地文件。

## 参考方式

主题提示词决定默认模式，选中参考库里的图后可以逐套调整。Macos 和光感玻璃优先保留标志的识别轮廓。新拟态提取局部形状。拟物、磨砂玻璃以功能物件为主体。iOS4 默认选择「保留轮廓」，把原 Logo 做成物件上的小徽记。例如金属抽屉可以把手柄上方的通用云朵换成云盘标志，保留金属质感和原有结构。选择「仅取配色」或「不用 Logo」时不传原图。每次生成仍只为每个选中主题请求一张三联图。
