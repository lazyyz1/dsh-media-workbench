# 新媒体工作台挂载说明（发给销售插件负责人）

> **一句话目标**：麻烦你**只动公司大工作台（`dsh-sales-workbench`）的公共底座部分**，把「新媒体工作台」作为第 3 个插件挂进侧边栏和统一登录网关里。
> **新媒体插件内部的功能、页面、AI复盘、飞书归档、原片存储，等你挂通入口后，我们自己回来独立迭代，不需要你改新媒体代码。**

---

## 一、你需要做的边界（明确不碰销售业务）

### ✅ 你只需要处理这 3 件公共底座的事
1. **合入公共接入补丁**（本目录 `01-公共底座补丁-office-media-v2.patch`，已基于你最新 `origin/main` `162f517` 做好冲突消解并实测通过）：
   - **零改动** `sales-inbox/modules/` 下任何销售业务代码；
   - **零改动** 你的 V3.1 侧栏脚本 `deploy/linux/office-sidebar.mjs`；
   - 完整保留你的 AI 军师流式压缩排除、客户归档进度、`coachKnowledge.stop()`、`triggerCustomerFacts`、`DSH_OFFICE_SIDEBAR_SUBMENU`；
   - 默认开关是关闭的（`OFFICE_MEDIA_ENABLED=false`），未开开关时对线上销售/老板看板零影响。
2. **配置公共网关与权限规则**（按老板最新拍板口径）：
   - **侧边栏 3 插件**：`销售`（`0`）+ `老板看板`（`2`）+ `新媒体工作台`（`3`），点新媒体直接同域顶层跳转 `/media`（不嵌 iframe）。
   - **新媒体部门免审批**：填上 `OFFICE_MEDIA_DEPARTMENT_IDS=<飞书新媒体部门ID>`，在职的新媒体部门成员无需逐人审批自动能进。
   - **销售管理员 = 超级管理员**：开启 `OFFICE_MEDIA_SUPER_ADMIN_UNRESTRICTED=true`，超级管理员所有插件无限制；普通非新媒体销售完全看不到入口、访问 `/media` 返回 `403`。
   - **纯新媒体员工**：登录后直跳 `/media`，**不会为其拉起个人 Harness 实例**，不占销售侧资源。
3. **在宿主机上给新媒体留好对接端口并把 `dsh-media-api` 挂起来**：
   - `office-gateway`（`127.0.0.1:3083`）把 `/media` 和 `/media/api/v1/*` 转发给新媒体独立进程 `dsh-media-api`（`127.0.0.1:3460`）。
   - 具体密钥生成、Caddy 引入、systemd 挂载和验证命令全部整理在 `02-密钥与服务端挂载命令参考.md`，新媒体服务本身的 systemd 模板也放在 `03-新媒体服务部署模板/` 里方便你对照。

### ❌ 这些不需要你管（等你挂通我们自己改）
- 新媒体工作台内部业务逻辑、前端页面、拍剪/投流/海豚同步、DeepSeek 复盘、飞书目录写入（后续测试也会锁定在老板指定的 `99_历史归档` 测试子目录下，不碰正式表）、视频原片存储（COS）。

---

## 二、本代码包目录一览

```text
发给同事-新媒体插件挂载包-2026-12-23/
├── 00-先看这个-给同事的挂载说明.md          ← 本文件（分工边界与验收清单）
├── 01-公共底座补丁-office-media-v2.patch    ← 直接打在 dsh-sales-workbench origin/main(162f517) 上
├── 02-密钥与服务端挂载命令参考.md            ← 生成独立密钥、配 Caddy/systemd、3步冒烟与30秒回滚
└── 03-新媒体服务部署模板/                    ← dsh-media-api/worker 的 systemd 与 env 模板参考
```

---

## 三、补丁改动清单（方便你 Code Review）

总共 23 个文件，分为 **12 个独立新增文件** + **11 个公共文件最小接入点**：

### 1. 12 个独立新增文件（不影响任何原文件）
- `sales-inbox/core/external-{grants,outbox,proof,web}.mjs`：外部插件准入（含部门免审/超管放行）、离职异步撤权队列、独立 Ed25519 验签、`/media` 网关代理
- `deploy/linux/office-external-panels.mjs` + `deploy/linux/office-external-panel-client.js`：独立注册侧栏第 3 项「新媒体工作台」（`order: 3`），**不碰 `office-sidebar.mjs`**
- `deploy/linux/caddy/office-media.Caddyfile` + `deploy/linux/config/office-media*.example`（3 个）
- `tests/office-external.test.mjs` + `tests/office-media-joint.mjs`

### 2. 11 个公共文件接入点
| 文件 | 改动摘要 |
|---|---|
| `sales-inbox/plugins-registry.mjs` | 注册 `media` 外部插件条目，默认受开关控制 |
| `sales-inbox/people.mjs` | 离职事务内加 1 行 `enqueueDeparture(...)` 写本地 outbox（零网络 IO） |
| `sales-inbox/core/index.mjs` | 初始化 `externalGrants` / `externalDelivery`；保留 `coachKnowledge.stop()` 与 `triggerCustomerFacts` |
| `sales-inbox/core/office-api.mjs` | 增加 `mediaPrincipal` / `authorityCheck` / 登出失效 / 超管权限调整接口 / 手机回跳安全校验 |
| `sales-inbox/server.mjs` | 仅在 `OFFICE_MEDIA_ENABLED=true` 时开放 loopback 内部接口 `/internal/office/v1/media/principal` 和 `authority-check` |
| `deploy/linux/office-gateway.mjs` | 接入 `prepareOfficeExternalPanels` 与 `.profile-stamp`；`harnessEnvironment` 保留 `DSH_OFFICE_SIDEBAR_SUBMENU` 并隔离媒体密钥；`/media` 提前路由；纯新媒体员工访问 `/` 直跳 `/media` 不起 Harness |
| `deploy/linux/work-pulse-routes.mjs` | 编码路径防御正则补 `media` |
| `deploy/linux/office-lobby.html` | `/media` 登录回跳安全路径校验 |
| `deploy/linux/office-admin.html` | 给超管在员工列表行内增加「新媒体权限」微调按钮 |
| `deploy/linux/caddy/Caddyfile` | 销售域名对 `/media* /healthz /readyz /internal*` 返回 404（保留 AI 军师 3 条压缩排除） |
| `deploy/linux/caddy/hr.Caddyfile` | `@vpn` 内单行 `import office-media.Caddyfile`（保留 AI 军师压缩排除） |

---

## 四、合入后的 3 步本地回归（我方已在 `origin/main @ 162f517` 实测 100% 通过）

```bash
# 1. 打补丁
git checkout -b feat/integrate-media-plugin origin/main
git apply --check 01-公共底座补丁-office-media-v2.patch
git apply 01-公共底座补丁-office-media-v2.patch

# 2. 原有构建与全量办公回归（我方实测：全部 check 通过 + 98/98 办公测试通过）
node docs/frontend-handoff/verify.mjs --checks
node scripts/build-client.mjs --check
node scripts/build-mobile-client.mjs --check
node scripts/build-boss-board-client.mjs --check
node --test tests/*office*.test.mjs

# 3. 如有拉取 dsh-media-workbench，可跑跨仓真实联调（我方实测 31/31 通过）
MEDIA_TEST_ROOT=/path/to/dsh-media-workbench node --test tests/office-external.test.mjs tests/office-lobby.test.mjs tests/office-media-joint.mjs
```

---

## 五、挂上去之后，麻烦回传 3 条信息给我们（我们回来接着改新媒体）

等你把公共底座和入口挂通后，把下面 3 条回发给老板，我们就能直接接着迭代新媒体功能、不再打扰销售线：
1. **公网办公域名与端口确认**：确认公网访问地址（即 `MEDIA_OFFICE_ORIGIN`，如 `https://office.xxx.com`）以及 `dsh-media-api` 监听在 `127.0.0.1:3460`。
2. **飞书新媒体部门 ID**：确认已填入 `OFFICE_MEDIA_DEPARTMENT_IDS`（顺便发我们一下，方便我们核对新媒体内部分工初始化）。
3. **后续新媒体发版方式**：确认服务器 `/opt/dsh-media-workbench` 是拉取 `lazyyz1/dsh-media-workbench` 的 `main` 还是 `feat/media-v2` 分支（后续新媒体迭代只需更新 `/opt/dsh-media-workbench` 并重启 `dsh-media-api`/`dsh-media-worker`，完全不用动销售服务）。
