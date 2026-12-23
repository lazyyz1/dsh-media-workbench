# 独立子域名挂载、密钥生成与两层回滚命令参考（v2.1）

> 生产架构一览：
> - 办公主域：`https://office.ipcontenthub.com` → `dsh-office-gateway` (`127.0.0.1:3083`) + `dsh-sales-core` (`127.0.0.1:3093`)
> - 新媒体独立子域：`https://media.ipcontenthub.com` → Caddy 直连 `dsh-media-api` (`127.0.0.1:3460`)
> - 媒体独立数据目录：`/var/lib/dsh-media`（系统用户 `dsh-media`，物理隔离 `/var/lib/dsh-sales`）

---

## 一、域名解析与 Caddy 配置

1. **DNS**：新增 A/CNAME 记录 `media.ipcontenthub.com` 指向本机公网 IP。
2. **Caddy**：
   - 将 `deploy/linux/caddy/media-subdomain.Caddyfile.example` 启用为 `media.ipcontenthub.com` 的站点块（直连 `127.0.0.1:3460`，自带安全头、分级体积上限与 `/internal /healthz /readyz` 404）。
   - 在办公域 `office.ipcontenthub.com` 内保留 `import office-media.Caddyfile`（此时 `office-gateway` 仅处理 `GET /media` 单点登录 302 跳转，办公域拒绝 `/media/api/*`）。

---

## 二、一次性生成隔离密钥（不与销售任何密钥复用）

```bash
umask 077
mkdir -p /etc/office-private /etc/dsh-media /run/dsh-office
chmod 0700 /etc/office-private

openssl genpkey -algorithm ED25519 -out /etc/office-private/exchange.pem
openssl genpkey -algorithm ED25519 -out /etc/office-private/events.pem
openssl pkey -in /etc/office-private/exchange.pem -pubout -out /etc/office-private/exchange.pub.pem
openssl pkey -in /etc/office-private/events.pem   -pubout -out /etc/office-private/events.pub.pem

node -e "const c=require('crypto'),fs=require('fs'); for (const n of ['principal','api','worker']) fs.writeFileSync('/etc/office-private/'+n, c.randomBytes(32).toString('base64url')+'\n', {mode:0o600});"

id -u dsh-media >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin dsh-media
install -o dsh-media -g dsh-media -m 0400 /etc/office-private/api    /etc/dsh-media/api.auth
install -o dsh-media -g dsh-media -m 0400 /etc/office-private/worker /etc/dsh-media/worker.auth

# 打印公钥 JSON 贴入 /etc/dsh-media/api.env
node -e "const fs=require('fs'); console.log('MEDIA_TRUSTED_EXCHANGE_KEYS_JSON=' + JSON.stringify({'exchange-01': fs.readFileSync('/etc/office-private/exchange.pub.pem','utf8')})); console.log('MEDIA_TRUSTED_EVENT_KEYS_JSON=' + JSON.stringify({'event-01': fs.readFileSync('/etc/office-private/events.pub.pem','utf8')}));"
```

---

## 三、公共底座配置（在非销售高峰维护窗执行一次性重启）

1. `dsh-office-gateway` drop-in（参考 `deploy/linux/config/office-media-gateway.conf.example`）：
   - `OFFICE_MEDIA_ENABLED=true`
   - `OFFICE_MEDIA_ORIGIN=http://127.0.0.1:3460`
   - `OFFICE_MEDIA_PUBLIC_ORIGIN=https://media.ipcontenthub.com`
   - `OFFICE_MEDIA_KILL_FILE=/run/dsh-office/media-disabled`
2. `dsh-sales-core` drop-in（参考 `deploy/linux/config/office-media-core.conf.example`）：
   - `OFFICE_MEDIA_ENABLED=true`
   - `OFFICE_MEDIA_ORIGIN=http://127.0.0.1:3460`
   - `OFFICE_MEDIA_DEPARTMENT_IDS=<飞书新媒体主部门ID>`
   - `OFFICE_MEDIA_DEPT_CACHE_TTL_MS=86400000`
   - `OFFICE_MEDIA_SUPER_ADMIN_UNRESTRICTED=true`（仅放行 `roles.sales === 'admin'`）
   - `OFFICE_MEDIA_KILL_FILE=/run/dsh-office/media-disabled`
3. 维护窗重载：`systemctl daemon-reload && systemctl restart dsh-sales-core dsh-office-gateway && systemctl reload caddy`

---

## 四、新媒体服务首次起服（独立进程，后续更新零打扰销售）

```bash
# 1. 拉取 dsh-media-workbench feat/media-v2 到 /opt/dsh-media-workbench
# 2. 按 api.env.example 配置 /etc/dsh-media/api.env：
#    MEDIA_OFFICE_ORIGIN=https://office.ipcontenthub.com
#    MEDIA_PUBLIC_ORIGIN=https://media.ipcontenthub.com
#    MEDIA_AUTO_PROVISION_DEFAULTS=true
#    MEDIA_PORT=3460
#    MEDIA_AUTHORITY_URL=http://127.0.0.1:3093/internal/office/v1/authority-check
#    MEDIA_CONTROL_FILE=/var/lib/dsh-media/runtime-control.json
#    首次挂载先保持 MEDIA_AI_ENABLED=false / MEDIA_FEISHU_ENABLED=false / MEDIA_STORAGE_ENABLED=false
mkdir -p /var/lib/dsh-media /var/cache/dsh-media/tmp /var/cache/dsh-media/work
chown -R dsh-media:dsh-media /var/lib/dsh-media /var/cache/dsh-media
sudo -u dsh-media MEDIA_DB_PATH=/var/lib/dsh-media/media.sqlite node /opt/dsh-media-workbench/server/db/migrate.mjs

cp /opt/dsh-media-workbench/deploy/linux/dsh-media.slice /opt/dsh-media-workbench/deploy/linux/dsh-media-api.service /etc/systemd/system/
install -m 0755 -o root -g root /opt/dsh-media-workbench/deploy/linux/office-media-disable.sh /usr/local/sbin/office-media-disable
systemctl daemon-reload
systemctl enable --now dsh-media-api.service
```

---

## 五、两层回滚演练命令

### 第一层：应急零重启热熔断（< 1 秒阻断新媒体，销售 0 秒中断）
```bash
sudo /opt/dsh-media-workbench/deploy/linux/rollback.sh --disable-media
```
- 写入 `/var/lib/dsh-media/runtime-control.json` 停流 + 写入 `/run/dsh-office/media-disabled`（**不重启销售 Core/Gateway**，1 秒内拦截 `/media`、清会话、停写 `office_external_outbox`）+ 停止 `dsh-media-api`/`dsh-media-worker`。
- 恢复时删除 `/run/dsh-office/media-disabled` 并启动 `dsh-media-api.service` 即可。

### 第二层：完整代码回退（仅当公共底座本身需回退版本时）
- 按销售常规发布流程在维护窗回退 `dsh-sales-workbench` 到上一正式 tag 并重启 Core/Gateway。
