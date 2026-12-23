# 新媒体工作台接入方案 v2.1（已逐项闭环 5 项上线前风险）

> **致销售插件负责人**：感谢详细的 272 项回归和 5 项风险排查！我们已按你的建议和老板最新拍板口径，**逐项完成代码修复、新增专项自动化验收，并同步推上了两个独立分支**（仍未碰两仓 `main`）。

---

## 一、5 项上线前风险逐条闭环情况

### 1. 首次上线重启窗口（约 8 秒短断）
- **应对**：公共底座首次合入与重启（`dsh-sales-core` + `dsh-office-gateway`）安排在**非销售工作时段**（如晚 22:00 后或早 08:30 前）。
- **上线后零打扰**：采用独立子域名直连 `127.0.0.1:3460` 后，后续新媒体前后端独立迭代**只需更新 `/opt/dsh-media-workbench` 并重启 `dsh-media-api`/`dsh-media-worker`，完全无需重启销售 Core 或办公网关，销售零中断**。

### 2. 权限规则精确收敛（7 类身份全部按你的建议修齐并测通）
已修改 `sales-inbox/core/external-grants.mjs` 与 `sales-inbox/core/office-api.mjs`，并在 `tests/office-external.test.mjs` 新增 7 类身份全矩阵单测：

| 员工身份 | 修复后行为 | 说明 |
|---|---|---|
| **销售超级管理员**（`roles.sales === 'admin'`） | ✅ 自动进入并可管理新媒体 | 唯一不受限制的超管口径 |
| **分级销售管理员**（`roles.sales === 'manager'`） | ❌ 拒绝 | 保持现有销售体系不变 |
| **普通销售**（`roles.sales === 'sales'`） | ❌ 拒绝 | 保持现有销售体系不变 |
| **新媒体主部门员工**（`primaryDepartmentId` 匹配 + 同任期 + 24h 内新鲜缓存） | ✅ 免审批自动进入 | 登录时强制刷新飞书部门缓存 |
| **兼职新媒体部门的销售**（主部门为销售） | ❌ 拒绝 | **仅认 `primaryDepartmentId`**；确需放行由销售超管单独授权 |
| **独立公司管理员**（`company === 'admin'` 无 `sales === 'admin'`） | ❌ 不默认授予 | 彻底剥离，不再继承新媒体准入与管理权 |
| **部门缓存过期（>24h）或复职任期不匹配（`epoch` 不一致）** | ❌ 严格拒绝 | 强校验 `cached.epoch === employmentEpoch` 与 `checkedAt` 有效期 |

### 3. 新媒体部门首次免审批登录即用（消除 `/media/api/v1/me` 403）
已在 `dsh-media-workbench/server/auth/session-service.mjs` 与 `server/config.mjs` 补齐 `MEDIA_AUTO_PROVISION_DEFAULTS=true`：
- **新媒体主部门员工首登**：自动初始化**不含财务数据**的基础拍剪岗位（`['shooter', 'editor']`，`can_view_funds = 0`），首登即返回 `200 OK` 可直接使用，且对资金/投流/管理接口严格返回 `403`（零财务数据泄露）。
- **销售超级管理员首登**（`pluginRoles` 含 `access_admin`）：自动初始化 `boss` 角色 + 全权，可直接在页面内调整其他成员分工。
- 已在 `dsh-media-workbench/tests/fused-audit-fixes.test.mjs` 完整端到端验证通过。

### 4. 浏览器同源彻底隔离：升级为独立子域名 `https://media.ipcontenthub.com`
采纳你的建议，老板已拍板直接采用**独立子域名 + 统一飞书单点登录跳转**：
- **交互流程（员工无感）**：
  1. 员工在 `https://office.ipcontenthub.com` 侧边栏点击「新媒体工作台」（`order: 3`，零改动 `office-sidebar.mjs`），或纯新媒体员工在 `/office-login` 飞书登录后进入 `GET https://office.ipcontenthub.com/media`。
  2. `office-gateway`（配 `OFFICE_MEDIA_PUBLIC_ORIGIN=https://media.ipcontenthub.com`）核验飞书会话并向 `127.0.0.1:3460/internal/media/v1/session-exchange` 签发一张 **30 秒一次性单次消费票据 `ssoTicket`**，直接 `302` 跳转至 `https://media.ipcontenthub.com/media/sso/consume?ticket=...`。
  3. `dsh-media-api` 原子消费该票据（防重放），在 **`media.ipcontenthub.com` 独立域下签发 `HttpOnly; Secure; SameSite=Lax` 的 `media_session` Cookie**，后续所有页面与 `/media/api/v1/*` 请求由 Caddy 直连 `127.0.0.1:3460`，**不再经过 `office-gateway`**。
- **彻底隔离收益**：
  - 浏览器同源策略天然隔离 `media.ipcontenthub.com` 与 `office.ipcontenthub.com`，`sales_workbench` Cookie 绝不发往新媒体域；新媒体端写操作严格校检 `Origin === https://media.ipcontenthub.com` + `X-CSRF-Token`；
  - 办公域拒绝 `/media/api/*`（返回 `404`）；
  - 后续新媒体前端独立发版**无需销售侧做同源安全审查**。
- 新媒体子域名 Caddy 配置已备好：`deploy/linux/caddy/media-subdomain.Caddyfile.example`。

### 5. 回滚拆分两层 + 零重启热熔断 + 资源与故障隔离
- **一级应急止血（< 1 秒生效，零重启销售 Core / Gateway，销售 0 秒中断）**：
  - 新增 `OFFICE_MEDIA_KILL_FILE=/run/dsh-office/media-disabled`（≤800ms 缓存刷新）。
  - 执行 `sudo /opt/dsh-media-workbench/deploy/linux/rollback.sh --disable-media` 时：
    1. 向 `/var/lib/dsh-media/runtime-control.json` 写入 `MEDIA_MASTER_ENABLED=false`（新媒体侧立即拒流）；
    2. 调用 `/usr/local/sbin/office-media-disable` 写入 `/run/dsh-office/media-disabled` → **不重启销售 Core/Gateway**，1 秒内同步生效：`/media` 返回 `503`、清空 Gateway 缓存会话、停止 `office_external_outbox` 新写入、验证 `/office-healthz` 保持 `200`；
    3. 停止 `dsh-media-worker` / `dsh-media-api` 并确认 `127.0.0.1:3460` 端口关闭。
- **二级公共代码回退**：如需将 `dsh-sales-workbench` 的公共提交完整回退，单独按销售发版流程在维护窗执行 `git revert` 并重启 Core/Gateway，与一级应急停机解耦。
- **宿主机资源与故障硬隔离**（见 `dsh-media-workbench/deploy/linux/`）：
  - 独立系统用户 `dsh-media` + 独立 cgroup 切片 `dsh-media.slice`（总上限 `CPUQuota=150%`, `MemoryMax=3G`, `TasksMax=256`, `IOWeight=20`）；
  - `dsh-media-api.service` / `dsh-media-worker.service` 各自 `Nice=15`, `CPUQuota=100%`, `MemoryMax=1536M`, `InaccessiblePaths=-/etc/dsh-sales -/var/lib/dsh-sales -/backup/dsh-sales`，物理无法读写销售任何文件与数据库。

---

## 二、最新 GitHub 分支与验收结果

- **大工作台公共补丁分支**：`lazyyz1/dsh-sales-workbench` → `feat/office-external-plugin-media-v2`
  - `docs/frontend-handoff/verify.mjs --checks`：通过
  - `tests/office-external.test.mjs` + `office-lobby.test.mjs` + `office-media-joint.mjs`：**32 / 32 通过**
  - `tests/*office*.test.mjs` 全量办公回归：**99 / 99 通过（0 失败）**
- **新媒体独立服务分支**：`lazyyz1/dsh-media-workbench` → `feat/media-v2`（老板已为你开通只读权限）
  - `node scripts/check.mjs`：202 模块 / 4 活资产通过
  - 全量单测：**375 / 375 通过（0 失败）**
