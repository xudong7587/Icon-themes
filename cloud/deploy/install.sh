#!/usr/bin/env bash
# First install only, Ubuntu 24.04 / Linux x86_64. Do not run in an existing site.
set -Eeuo pipefail
umask 027
cd "$(dirname "$0")"
[[ $EUID -eq 0 && $(uname -m) = x86_64 ]] || { echo '请在 x86_64 云主机使用 sudo'; exit 2; }
for item in nginx systemctl certbot curl ss openssl runuser useradd sha256sum getent; do command -v "$item" >/dev/null; done
sha256sum --quiet -c manifest.sha256
[[ -z $(find app official deploy ! -type f ! -type d -print -quit) ]] || exit 2
site=icon-themes.dunn.fun
target=/etc/nginx/conf.d/icon-themes.conf
hook=/etc/letsencrypt/renewal-hooks/deploy/icon-themes
for path in /opt/icon-themes /etc/icon-themes /var/lib/icon-themes /var/lib/icon-library /var/www/icon-themes "$hook" "$target" /etc/systemd/system/icon-{themes.service,library.service,library.timer}; do
    if [[ -e $path || -L $path ]]; then echo "目标已存在，未覆盖 $path"; exit 2; fi
done
for user in icon-themes icon-library; do
    if getent passwd "$user" >/dev/null || getent group "$user" >/dev/null; then echo "系统已有 $user"; exit 2; fi
done
# Require one matching A record for the site and the parent domain.
# No deployment address is embedded in the distributable.
if ! expected=$(getent ahostsv4 "${site#*.}" | awk '{print $1}' | sort -u) ||
   ! actual=$(getent ahostsv4 "$site" | awk '{print $1}' | sort -u) ||
   [[ ! $expected =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ || $actual != "$expected" ]]; then
    echo "请检查 $site 与 ${site#*.}，两者均应查询到同一个唯一 A 记录"; exit 2
fi
if getent ahostsv6 "$site" | grep -v '::ffff:' >/dev/null; then echo '请检查子域名有无未配置的 IPv6 解析'; exit 2; fi
systemctl is-active --quiet nginx
nginx -t
nginx -T 2>/dev/null | grep -F 'include /etc/nginx/conf.d/*.conf;' >/dev/null || { echo '请核实 nginx 是否加载 conf.d'; exit 2; }
if nginx -T 2>/dev/null | grep -F "$site" >/dev/null; then echo '域名已在使用'; exit 2; fi
listener=$(ss -H -lnt 'sport = :21878')
if [[ -n $listener ]]; then echo '本机端口 21878 已被使用'; exit 2; fi
[[ $(df -Pk /var | awk 'NR==2{print $4}') -gt 3145728 ]] || { echo '请预留 3 GiB 磁盘空间'; exit 2; }
if [[ $# = 1 ]]; then
    owner_hash=$(cat -- "$1")
else
    read -r -s -p '请输入 Mac 生成的 owner.sha256 内容，不要输入令牌原文 ' owner_hash
    echo
fi
[[ $owner_hash =~ ^[a-f0-9]{64}$ ]] || { echo '摘要格式错误'; exit 2; }
work=$(mktemp -d /var/tmp/icon-themes.XXXXXX)
changed=0
systemd_ready=0
rollback(){
    echo "安装未完成，检查 $work 及 journalctl -u icon-themes。其他网站配置未覆盖。" >&2
    if [[ $changed = 1 ]]; then
        mv "$target" "$work/failed-nginx.conf" || true
        nginx -t && systemctl reload nginx || true
    fi
    if [[ $systemd_ready = 1 ]]; then systemctl disable --now icon-library.timer icon-themes.service || true; fi
}
trap rollback ERR
install -d -m755 /var/www/icon-themes
install -m644 deploy/http.conf "$target"
changed=1
nginx -t
systemctl reload nginx
certbot certonly --non-interactive --keep-until-expiring --webroot -w /var/www/icon-themes -d "$site" --cert-name "$site"
openssl x509 -in "/etc/letsencrypt/live/$site/fullchain.pem" -noout -checkhost "$site"
useradd --system --no-create-home --user-group --home /var/lib/icon-themes --shell /usr/sbin/nologin icon-themes
useradd --system --no-create-home --user-group --home /var/lib/icon-library --shell /usr/sbin/nologin icon-library
install -d -m755 /opt/icon-themes
install -d -m750 -o root -g icon-themes /etc/icon-themes
install -d -m700 -o icon-themes -g icon-themes /var/lib/icon-themes
install -d -m750 -o icon-library -g icon-library /var/lib/icon-library
install -m640 -o root -g icon-themes /dev/null /etc/icon-themes/owner.sha256
printf '%s\n' "$owner_hash" > /etc/icon-themes/owner.sha256
unset owner_hash
cp -R app /opt/icon-themes/
chown -R root:root /opt/icon-themes/app
chmod -R a+rX,go-w /opt/icon-themes/app
chmod 755 /opt/icon-themes/app/node
cp -R official/. /var/lib/icon-library/
chown -R icon-library:icon-library /var/lib/icon-library
chmod -R u+rwX,g+rX,o-rwx /var/lib/icon-library
cd /opt/icon-themes/app
runuser -u icon-themes -- ./node -e "require('sharp');require('node:sqlite')"
cd - >/dev/null
install -m644 deploy/icon-*.service deploy/icon-library.timer /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/icon-{themes.service,library.service,library.timer}
systemctl daemon-reload
systemd_ready=1
systemctl enable --now icon-themes.service
curl --fail --retry 6 --retry-connrefused --retry-delay 1 -sS http://127.0.0.1:21878/health >/dev/null
cat deploy/http.conf deploy/https.conf > "$target"
nginx -t
systemctl reload nginx
for url in health check api/v1/market icon-library/index.json; do
    curl -fsS --max-time 12 --retry 3 --retry-all-errors --resolve "$site:443:127.0.0.1" "https://$site/$url" >/dev/null
done
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
install -m755 deploy/renew.sh "$hook"
systemctl enable --now icon-library.timer
trap - ERR
rmdir "$work"
echo '已完成本机 HTTPS 检查。请通过外网验证 https://icon-themes.dunn.fun/check'
