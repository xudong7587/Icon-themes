# Icon-themes 云服务 1.4.3 首次安装

**仅供官方站点维护者首次部署。** [安装工作室](../README.md#用-docker-镜像安装)或[升级微应用](plugin.md#安装和使用)无需下载云服务包。已部署的站点请勿重复执行安装脚本。

目标为阿里云 Ubuntu 24.04 x86_64，复用已有 Nginx 与 Certbot。安装包内含 Linux x64 Node.js、图像依赖及初始公开图库，无须在云端拉取容器或下载 npm 依赖。正式上线前，先由站点所有者核对下述环境和安装包校验值。

## 上线顺序

1. 在阿里云解析的 `dunn.fun` 下新增独立的 `icon-themes` A 记录，值与 `dunn.fun` 的唯一 A 记录相同，TTL 600 秒。使用直接解析。保留根域、通配符及原有站点。该服务只监听 IPv4。若有同名 CNAME 或 AAAA，先核对归属。仅需对外开放现有的 80、443，保留 21878 在回环接口。
2. 将 [icon-themes-cloud-1.4.3-linux-amd64.tar.gz](https://github.com/xudong7587/Icon-themes/releases/download/v1.4.3/icon-themes-cloud-1.4.3-linux-amd64.tar.gz) 和同版 [SHA256SUMS](https://github.com/xudong7587/Icon-themes/releases/download/v1.4.3/SHA256SUMS) 放到云主机私有目录。站点所有者另传只含随机令牌 SHA-256 摘要的 `owner.sha256` 文件，令牌原文留在本机。核对安装包摘要后再解压。脚本还会按包内 `manifest.sha256` 逐个核对文件。
3. 在 Workbench 或 SSH 用有 sudo 权限的账号检查系统。确认当前站点正常、Nginx 加载 `conf.d/*.conf`、Certbot 已注册和自动续期、站点无同名配置、磁盘至少可用 3 GiB。确认安装目录在本机可信路径下。执行以下命令。若使用交互模式，可省略脚本参数，在提示时粘贴 **摘要**。

```bash
set -e
umask 077
getent ahostsv4 icon-themes.dunn.fun
df -h /var
free -h
sudo nginx -t
sudo ss -lnt
sudo certbot certificates
grep '  icon-themes-cloud-1.4.3-linux-amd64.tar.gz$' SHA256SUMS | sha256sum -c -
mkdir icon-themes-1.4.3
tar --no-same-owner -xzf icon-themes-cloud-1.4.3-linux-amd64.tar.gz -C icon-themes-1.4.3
sudo bash icon-themes-1.4.3/install.sh "$PWD/owner.sha256"
```

脚本会拒绝覆盖旧安装，创建仅属于该子域名的站点、申请 HTTPS 证书、安装两个非登录服务账号和 systemd 单元，再检查本机 HTTPS。遇到安装中断，先查失败原因及脚本提示的保留目录。已启用的新站点配置会尝试撤回并重载 Nginx。系统账号、证书、服务文件和数据库可能保留，勿直接删除重试。

4. 在外网分别验证 `/health`、`/icon-library/index.json`、`/icon-library/previews/<索引版本>/sun-ios4.json`、`/api/v1/market`，确认 HTTPS 证书和域名正确后才打开 `https://icon-themes.dunn.fun/check`。请先核对原有网站仍能访问。再按索引里的地址请求一次全量包，验证解压后的长度与 SHA-256。用 Mac 保存的作者令牌登录，确认身份为 Sunny。页面不把令牌写入 URL 或浏览器持久存储，闲置 15 分钟退出。审批也可在已认证的作者工作室内进行。上线验收通过后再分发联网客户端。

## 权限和数据

- 首次初始化固定保留 Sunny 和编号 00001。工作室登录密码只用于该容器。市场使用独立的随机凭据，服务器保存摘要。不能凭同名注册取回权限。
- 第三方工作室首次联网按用户名登记。重名时在工作室里改名。服务器存编号、名称、角色、身份摘要、投稿状态、作品及其作者头像、下载量、限额和必要的审核记录。限额以带服务端密钥的 IP 摘要记账。服务器不接收工作室密码、导航卡片、配对令牌、私人图库或提示词。
- 公开读取已审核目录、预览、官方增补与定额下载。审核可查看本次投稿，批准、退回、下架或禁止投稿。管理员不能审自己的作品、操作其他管理员或授予权限。仅作者能调整角色。登录令牌具有对应账号的权限，请分开保管。管理员优先使用本人工作室审批页。
- 新投稿和替换都要解答算术图片题，验证绑定账号和来源 IP，3 分钟内有效。尝试即失效，失败请换题。应用在读取投稿内容和解码前验证答案。算术题只能增加自动化成本，仍需保留限流、额度和人工审查。
- 唯一允许上传的主题是固定结构的 JSON，内含独立的静态 WebP。服务器限定字段、总包 4 MiB、48 个必备应用、最多 200 枚已登记图标、尺寸与透明边距。逐张解码并重编码 256 原图，重建 64 预览。上传文件不进入网页目录。文字和图中是否夹带广告、冒用商标、违规内容或无授权图稿仍需人工检查。参考 [OWASP 文件上传指南](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)。
- 北京时间周一零点重置投稿限额，每 IP 3 次，普通账号及管理员也各 3 次。替换占用额度，删除不会退回。下载每天零点重置，每 IP 10 次。已认证的作者工作室免下载次数限制，匿名微应用走 IP 限额。反代按直接来源 IP 计数。若多设备共用出口，或 Sun-Panel 通过宿主转发请求，共用该出口额度。更换 CDN、负载均衡或上游代理前应重新核实真实 IP 配置。
- 首次官方全量下载约 16 MiB，每千次约 15.6 GiB。每 IP 持续速率为每分钟 1 次，允许短时突发，最多并发 2 个，全站最多 8 个。分块补齐有独立限流。官方流量与第三方主题下载额度分开统计。
- 预览只发 4 张小图。按 7 套各 48 枚实测，gzip 后约 314 至 548 KB，平均每千次下载约 439 MB。含更多项目的图包更大。该估算不含索引、官方补图、预览、协议开销和重试。IP 限额无法控制分布式访问的总流量，建议在阿里云设置实际带宽和流量告警。

## 维护

```bash
sudo systemctl status icon-themes --no-pager
sudo systemctl list-timers icon-library.timer
sudo journalctl -u icon-themes -u icon-library -n 50 --no-pager
sudo du -sh /var/lib/icon-themes /var/lib/icon-library
sudo systemctl start icon-library.service
```

运行时在 `/opt/icon-themes/app`，SQLite 数据库在 `/var/lib/icon-themes/market.db`，作者凭据摘要在 `/etc/icon-themes/owner.sha256`。升级前使用 SQLite 在线备份，或先停止 `icon-themes` 再备份完整数据目录（包括 WAL）和独立配置。定期验证备份可恢复。数据库及私有配置不可随公开安装包分发。轮换作者令牌时先在离线环境生成新随机令牌，替换云端摘要，重启服务，再在作者容器停机后更新 `/data/market-token`。云端摘要文件保持 `root:icon-themes`、权限 `0640`，用 `sudo -u icon-themes test -r /etc/icon-themes/owner.sha256` 确认服务可读。工作室令牌归容器内服务用户所有，权限 `0600`。如使用文件挂载，更新挂载源后重建容器。

官方分支仅由项目所有者维护。定时任务每 15 分钟检查一次，随机错开最多 1 分钟。校验新图后最后替换索引，仅最近两版保留完整压缩包，旧版本可走分块。恢复时还原整个图库目录并用 `node widget/test/official.mjs /图库目录` 验收，只恢复索引无法找回缺失的分块。云端镜像版本等于上游版本加 3。上游 v1 的 137 枚项目原标经补充 SunnyTV、MediaIndex、主题工作室三枚后，云端 v4 共 140 枚。打包时按 `widget/cloud-icons.json` 校验并收录 `cloud/art/` 中对应的 PNG，已有更高版本的图库会保留。若服务器访问 GitHub 受限，已有镜像继续服务，查看 `icon-library.service` 日志。服务账号不能写官方图库，同步账号无权读取市场数据库。官方图库和社区投稿分开存放。

进程限制为 API 384 MiB、同步任务 224 MiB。图片解码单路执行。主题包数据总上限 1 GiB，另需为数据库索引、日志、旧版官方文件和备份留出空间。公开目录达到 1,000 套或接近 4 MiB 时会阻止超出容量的新上架，需先做分页扩容。生产主机仍需结合现有服务检查实际负载。
