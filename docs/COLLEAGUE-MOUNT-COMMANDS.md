# 密钥生成、服务端挂载与 30 秒回滚命令参考

> 本文件供部署 `dsh-sales-workbench` 的同事对照操作。所有端口与路径均按两仓统一规范整理：
> - `dsh-office-gateway`：`127.0.0.1:3083`
> - `dsh-sales-core`：`127.0.0.1:3093`
> - `dsh-media-api`：`127.0.0.1:3460`
> - 媒体独立数据目录：`/var/lib/dsh-media`（与 `/var/lib/dsh-sales` 物理隔离）

---

## 一、一次性生成隔离密钥（不与销售任何密钥复用）

在宿主机以 `root` 执行：

```bash
umask 077
mkdir -p /etc/office-private /etc/dsh-media
chmod 0700 /etc/office-private

# 1) 两对独立的 Ed25519 密钥（Gateway 签 session-exchange，Core 签 grant/revoke 事件）
openssl genpkey -algorithm ED25519 -out /etc/office-private/exchange.pem
openssl genpkey -algorithm ED25519 -out /etc/office-private/events.pem
openssl pkey -in /etc/office-private/exchange.pem -pubout -out /etc/office-private/exchange.pub.pem
openssl pkey -in /etc/office-private/events.pem   -pubout -out /etc/office-private/events.pub.pem

# 2) 三把独立的 32 字节 base64url 服务通信密钥
node -e "const c=require('crypto'),fs=require('fs'); for (const n of ['principal','api','worker']) fs.writeFileSync('/etc/office-private/'+n, c.randomBytes(32).toString('base64url')+'\n', {mode:0o600});"

# 3) 给独立系统用户 dsh-media 拷贝它自己需要的那两份 auth 密钥（绝不给它私钥和销售密钥）
id -u dsh-media >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin dsh-media
install -o dsh-media -g dsh-media -m 0400 /etc/office-private/api    /etc/dsh-media/api.auth
install -o dsh-media -g dsh-media -m 0400 /etc/office-private/worker /etc/dsh-media/worker.auth
```

打印两把公钥的单行 JSON，稍后直接贴进 `/etc/dsh-media/api.env`：
```bash
node -e "const fs=require('fs'); console.log('MEDIA_TRUSTED_EXCHANGE_KEYS_JSON=' + JSON.stringify({'exchange-01': fs.readFileSync('/etc/office-private/exchange.pub.pem','utf8')})); console.log('MEDIA_TRUSTED_EVENT_KEYS_JSON=' + JSON.stringify({'event-01': fs.readFileSync('/etc/office-private/events.pub.pem','utf8')}));"
```

---

## 二、公共底座侧（`dsh-sales-workbench`）挂载配置

1. **Caddy 办公域名段内引入单行配置**（若使用独立办公域名 Caddyfile，在办公域 `route` 内、`reverse_proxy` 之前加入）：
   ```caddy
   import office-media.Caddyfile
   ```
   （补丁已自动在 `deploy/linux/caddy/hr.Caddyfile` 加上，并在销售域名 `Caddyfile` 拒绝 `/media*`。）

2. **为 `dsh-office-gateway` 和 `dsh-sales-core` 安装 systemd drop-in**（参考补丁里的 `deploy/linux/config/office-media-gateway.conf.example` 和 `office-media-core.conf.example`）：
   - 两边同时把 `OFFICE_MEDIA_ENABLED=false` 改为 `OFFICE_MEDIA_ENABLED=true`
   - 保持 `OFFICE_MEDIA_ORIGIN=http://127.0.0.1:3460`
   - 在 Core drop-in 中填入：
     - `OFFICE_MEDIA_DEPARTMENT_IDS=<飞书新媒体部门ID，多个用逗号分隔>`
     - `OFFICE_MEDIA_SUPER_ADMIN_UNRESTRICTED=true`
   - 重载：`systemctl daemon-reload && systemctl reload-or-restart dsh-sales-core dsh-office-gateway caddy`

---

## 三、新媒体独立服务侧（`dsh-media-workbench`）首次起服

参考本包 `03-新媒体服务部署模板/`：
1. 代码放至 `/opt/dsh-media-workbench`（来自 `lazyyz1/dsh-media-workbench`，当前最新已验分支 `feat/media-v2`）。
2. 复制 `03-新媒体服务部署模板/api.env.example` 到 `/etc/dsh-media/api.env`，填入：
   - `MEDIA_OFFICE_ORIGIN=https://<你的公网办公域名>`
   - `MEDIA_TRUSTED_EXCHANGE_KEYS_JSON` 与 `MEDIA_TRUSTED_EVENT_KEYS_JSON`（第一步输出的公钥）
   - `MEDIA_PORT=3460`、`MEDIA_AUTHORITY_URL=http://127.0.0.1:3093/internal/office/v1/authority-check`
   - **首次挂载阶段先保持** `MEDIA_AI_ENABLED=false`、`MEDIA_FEISHU_ENABLED=false`、`MEDIA_STORAGE_ENABLED=false`（先把人能登录、能看页面、能切三插件跑通，后续 AI/飞书我们自己回来开）。
3. 初始化独立 SQLite（由 `dsh-media` 用户执行迁移）：
   ```bash
   mkdir -p /var/lib/dsh-media /var/cache/dsh-media/tmp /var/cache/dsh-media/work
   chown -R dsh-media:dsh-media /var/lib/dsh-media /var/cache/dsh-media
   sudo -u dsh-media MEDIA_DB_PATH=/var/lib/dsh-media/media.sqlite node /opt/dsh-media-workbench/server/db/migrate.mjs
   ```
4. 安装并启动 `dsh-media-api.service`（先挂起 API 即可；`dsh-media-worker.service` 等后续开启 AI/飞书再启）：
   ```bash
   cp 03-新媒体服务部署模板/dsh-media.slice 03-新媒体服务部署模板/dsh-media-api.service /etc/systemd/system/
   install -m 0755 -o root -g root 03-新媒体服务部署模板/office-media-disable.sh /usr/local/sbin/office-media-disable
   systemctl daemon-reload
   systemctl enable --now dsh-media-api.service
   ```

---

## 四、挂通后的 4 项快速冒烟检查

1. **媒体服务本机健康**：`curl -fsS http://127.0.0.1:3460/readyz` → 返回 `200` 且 `status: "ready"`。
2. **销售原有接口零影响**：用原销售账号正常打开销售工作台、AI 军师、老板看板，全部无报错；普通非新媒体销售访问 `https://<办公域名>/media` 返回 `403` 且侧边栏不显示新媒体。
3. **超级管理员三插件齐显**：用销售管理员账号登录，侧边栏同时显示「销售」「老板看板」「新媒体工作台」，点击「新媒体工作台」进入 `/media`，且能从右上角切回销售/老板看板。
4. **新媒体部门免审直进**：用新媒体部门成员账号飞书登录，无需审批直接进入 `/media`（网关日志不会为其启动个人 Harness 实例）。

---

## 五、30 秒一键止血回滚（遇任何异常立即隔离，不影响销售）

```bash
sudo /opt/dsh-media-workbench/deploy/linux/rollback.sh --disable-media
```
30 秒内完成：写入动态止血开关 → 网关关闭 `/media` 路由并确认销售健康 → 停掉新媒体进程并确认 `127.0.0.1:3460` 端口关闭。
