# 方案 D 与运行边界

中立契约先行，新媒体独立运行，公共能力渐进剥离。办公底座管理租户、员工、任职周期、统一登录和插件准入。新媒体只持有已验签主体的投影，使用独立 SQLite 维护领域授权、作品、任务、审计与回执。禁止连接销售库、导入销售代码、按姓名认领、独立员工 OAuth 和按员工启动 Harness。销售管理员没有隐含准入权。

| 批次 | 责任与验收边界 |
|---|---|
| 1A | 本仓原生 Node.js 24 持久化、身份验证、事件接收、权限与最小 HTTP API |
| 1B | 办公侧提供插件注册、登录、双层 CSRF、服务认证、实时复验、持久事件投递与告警。双仓离线联调，生产入口默认关闭 |
| 1C | 本仓原生六节写档器，离线故障注入与独立实机脚本。真写、电脑和手机目视均须单独验收 |
| 1D | 01–10 平铺知识库注册表、canonical 正式档、投流双总账同步、只读规则快照与 v2 连续迁移。仅离线验收，默认无消费者 |
| 后续 | 完整生产流程、发布与资金账务、FFmpeg 和 ASR 流水线、操作页面与看板 |

## 进程

- Cordis 的 index.mjs、cordis.patch.yml 和 plugin/client 仅声明导航。重复 apply 无副作用。运行时为 external-web。公司角色为 member、access_admin、board_reader。只有 member 可换取本工作台会话。业务角色见 manifest.domainRoles。
- 浏览器经 Caddy 到办公网关 127.0.0.1:3083 的 /media 与 /media/*，再由网关转发给回环 API。公网屏蔽探针及内部路由，去除所有外来身份头。网关另须剥离客户端 Authorization、Cookie、内部断言和 CSRF 证明，验证办公会话后才可构造新请求。
- createMediaApiServer(config, { db, authorityClient }) 仅构造，start 才监听，close 仅关闭自建连接。内部 HTTP 与业务 HTTP 的凭证不可互换。
- Worker 独立启动、停止，默认空载。worker/dossier-authorization.mjs 的 createDossierJobGuard 供显式执行器注入，核对任务、任期、岗位、项目、业务线、账号、作品版本、资金字段与目录 ACL，每次写前在线复验。当前 API 只入队，未启用生产消费者。
- Linux 模板依赖 dsh-media 服务账户、Node.js 24 与独立环境文件。仅写 /var/lib/dsh-media 与 /var/cache/dsh-media。上线前验证服务用户无法读取销售资产和密钥，禁止将服务密钥传给员工子进程。

## 配置与探针

MEDIA_HOST 只接受 127.0.0.1，MEDIA_PORT 为 0 到 65535 的十进制整数，默认 3460，测试用 0。能力开关只接受 true 或 false，默认 false。须具备对应全部凭据，每项 8 到 4096 个可见 ASCII 字符。

| 开关 | 对应变量 |
|---|---|
| MEDIA_STORAGE_ENABLED | MEDIA_STORAGE_ACCESS_KEY、MEDIA_STORAGE_SECRET_KEY |
| MEDIA_ASR_ENABLED | MEDIA_ASR_API_KEY |
| MEDIA_AI_ENABLED | MEDIA_AI_API_KEY |
| MEDIA_FEISHU_ENABLED | MEDIA_FEISHU_APP_ID、MEDIA_FEISHU_APP_SECRET |

| 可选变量 | 含义 |
|---|---|
| MEDIA_DB_PATH、MEDIA_STATE_DIR | 专用库文件与现有状态目录。未指定状态目录时使用库所在目录。禁止指向其他业务库 |
| MEDIA_TRUSTED_EXCHANGE_KEYS_JSON、MEDIA_TRUSTED_EVENT_KEYS_JSON | 两个独立 JSON 对象，键为 kid，值为 Ed25519 SPKI 公钥 PEM。不得共享密钥材料 |
| MEDIA_AUTHORITY_URL | 权威检查完整 POST 地址。使用受信 HTTPS 或 127.0.0.1 上的服务认证代理。生产须由办公侧提供受保护的服务通道 |
| MEDIA_OFFICE_ORIGIN | 允许的精确办公 Origin，缺失则拒绝业务写入 |
| MEDIA_FEISHU_SPACE_ID、MEDIA_FEISHU_PARENT_NODE_TOKEN | 受控目录配置，空间 ID 仅传十进制字符串，按租户、注册目标、投影和授权核实。配置不会触发调用 |
| MEDIA_FEISHU_API_ORIGIN | 显式传输客户端的可信 OpenAPI HTTPS 源，由部署环境提供，禁止接收浏览器输入 |

GET /healthz 只报告存活、模式与能力布尔值。未配置也未注入库时 /readyz 返回 200 和 skeleton，所有业务与内部接口均 401。配置库后核对数据库可读、完整 schema 版本、撤权表、写目录和两组密钥，失败返回 503。就绪不代表权威服务或供应商在线。敏感请求另做实时检查。

## 独立迁移与回退

1. 停止访问目标库的进程。确认独立目录和文件所有者，首次部署使用全新空库。已有库先做 SQLite 一致性备份，在隔离路径恢复并核验 integrity_check、foreign_key_check、迁移版本和关键回执。禁止仅复制活跃 WAL 库的主文件。
2. 设置 MEDIA_DB_PATH 后独立执行 `npm run migrate`。空库依次执行 001、002。已有 v1 库只执行 002，13 张原表保留，新增 8 张 STRICT 表。逐版本独立同步事务，校验连续版本、结构、外键和完整性。失败仅回滚当前版本。旧 dossier_bindings、dossier_blocks、external_receipts 由只读触发器冻结，禁止自动迁移或认领旧双档。文件库使用 WAL、FULL、外键和 5000 ms 忙等待。内存测试使用 SQLite 的 memory 日志。
3. 启动 API 后核对两个探针、签名负例和跨租户负例。版本不符、回执不全或目录不可写时停止切换。回退时停写并保留现场，恢复已验证的完整副本及对应程序，重新对账外部结果。新库首次上线失败可切回无库骨架。禁止自动删表或回放未知结果的写请求。

## 1D 读写边界

2026-12-21 批准选项 A。05_一视频一档采用单目录 canonical 唯一正式档，与 06_每日投流总账同用 company_internal_full_v1 企业内部完整投影。employee_safe_v1 继续用于受限展示。内部可读不扩大写档、审片、导数或规则修改权限。逐次按任职、岗位、项目、业务线、对象、账号和字段复核，离职与权威不可用均拒绝。服务库资金物理分表，整数分和整数豆分别建模。浏览器不接收提取码、密钥、客户隐私，外部写稿始终走独立脱敏白名单。

剪辑随视频卡片上传同版转录文字稿为主，ASR 仍默认关闭。05 以绑定和租约代次保护写入，03、06 使用独立业务键和持久化写入令牌，08、09 只读并经审核后激活快照。应用级节流与同文档、同表队列只在进程内生效。部署时同一写目标应由单一消费者调度。目标、元数据、恢复步骤和四轮隔离验收见[写档契约](dossier-v2-contract.md)。禁止从业务请求构造测试注册表或直接调用底层传输接口。

## 1B 对接契约

权威字段和精确结构见 [office-identity-v1.mjs](../shared/contracts/office-identity-v1.mjs)。内部 POST 用 X-Office-Assertion 传紧凑 Ed25519 JWS，头仅 alg=EdDSA 和 kid。iss=dsh-office-platform，pluginId=media。签名包含 sub、tenantId、employmentEpoch、jti、iat、exp、method、原始 path 和小写十六进制 bodySha256。时间为 Unix 秒，最长 30 秒，禁止重放。原始 UTF-8 JSON 字节上限 16 KiB，禁止签名后重新序列化。事件重投按租户、事件 ID 与原始摘要确认。

| 内部路径 | 受众与请求体 |
|---|---|
| POST /internal/media/v1/session-exchange | dsh-media-api，OfficePrincipalV1。声明另含与正文一致的 grantVersion、pluginRoles、sessionId、sessionVersion |
| POST /internal/media/v1/employment-revocations | dsh-media-events，EmploymentRevocationEventV1。未知任期也可预先冻结，迟到旧任期仅记回执和审计 |
| POST /internal/media/v1/grant-changes | dsh-media-events，GrantChangeEventV1。岗位变化递增 grantVersion，旧会话、授权和任务失效，禁止恢复旧任期权限 |

令牌只在网关与服务间传递，寿命上限 60 秒，返回的 expiresAt 为 Unix 毫秒。数据库只保存令牌 SHA-256。首次换票不授予领域权限，业务访问需要服务端同任期、同版本、同项目与业务线的岗位及账号授权。可按作品进一步限制。管理员无默认金额权限。

| 业务接口 | 规则 |
|---|---|
| GET /media/api/v1/me | 返回最小主体版本、领域岗位和资金资格。无本地授权返回 403 |
| GET /media/api/v1/videos/:videoId/summary | 返回本租户授权作品的片号、版本与总播放。所有角色均不返回账务 |
| POST /media/api/v1/videos/:videoId/dossier/sync | 负责人或运营，正文 `{"version":1}`，Idempotency-Key 必填。网关校验浏览器来源与 CSRF 后传精确 Origin 和 X-CSRF-Token，后者为完整 Authorization 头值的 SHA-256 小写十六进制摘要。相同请求返回原任务，冲突 409 |

敏感动作即时 POST AuthorityCheckRequestV1。结果只接受单字段 status。VALID 后再验本地权限，INVALID 清理对应会话，UNAVAILABLE、超时、格式错误或无客户端均返回 503 SERVICE_UNAVAILABLE。无历史授权宽限。

shared/ 保持纯函数。排期按 UTC+8 本地分钟，区间左闭右开。交接按 rawVersion，share.passcode 只在受控内存中使用，禁止直接投影交接对象。

### Batch 1B 办公准入和回跳

办公 Core 与办公网关均须显式设置 `OFFICE_MEDIA_ENABLED=true`。默认值为 `false`，关闭时不发票、不启动个人实例。办公域只代理 `/media` 和 `/media/*` 到网关，拒绝外网探针、内部接口及媒体 WebSocket。电脑扫码、手机同窗飞书授权继续使用办公登录，回跳只允许本地业务路径，查询串随目标保留。网关对未登录文档返回 401 和办公登录入口。当前入口页只展示登录结果和岗位查询，完整业务 UI 另行验收。

公司管理员在办公端维护独立准入。只有显式 member 能够换票。access_admin 和 board_reader 均不能单独进入。读写媒体对象还要求媒体库中独立的领域岗位与账号授权。销售停岗不会改变任期或媒体角色。首次任职周期为 0，后续取公司复职 enable 事件序号，复职须重新授权。岗位变更追加 grantVersion，提交操作者、时间、角色集合及出站事件。

每次请求都向 Core 的 `GET /internal/office/v1/media/principal` 复验。网关使用独立 office-gateway 服务凭据及唯一的 sales_workbench Cookie。Core 只返回 OfficePrincipalV1。未登录或失效返回 401，缺少 member 返回 403，不可用、超时或异常返回 503。媒体请求完全绕开销售宽限缓存。网关短票绑定租户、人员、sessionId、sessionVersion、employmentEpoch、grantVersion 和角色，最长 60 秒。办公登出撤销当前 Cookie 和对应票据缓存，提升该员工的会话版本。其他仍有效的办公登录下次访问重新换票。原始会话标识不会离开办公侧。

### 双层 CSRF 与实时复验

1. 浏览器只持有办公 HttpOnly Cookie 以及网关生成的防伪证明。页面 meta csrf-token 或读取响应头 X-CSRF-Token 提供与身份和版本绑定的证明。写入要求该请求头、精确办公 Origin 及有效办公会话同时成立。拒绝外来 Authorization、X-Office-* 等身份头。
2. 网关另建请求，内部 Authorization 为短会话 Bearer，Origin 为已配置的办公源。写入的 X-CSRF-Token 为完整 Authorization 的 SHA-256。浏览器 Cookie、外来身份头和第一层证明均不转发。响应不透传上游头和 Cookie，禁止返回内部令牌。
3. API 和 Worker 分别配置 `MEDIA_API_AUTHORITY_FILE` 或 `MEDIA_WORKER_AUTHORITY_FILE`，仅一项，绝对路径。两者通过 `MEDIA_AUTHORITY_URL` 调用 `POST /internal/office/v1/authority-check`。请求带独立服务 Bearer 和 X-Office-Service（media-api 或 media-worker），禁止重定向。凭据为各自独立生成的 32 字节随机值的 base64url 编码。传输超时 2500 毫秒。服务身份缺失或不匹配返回 401，浏览器来源或 Cookie 被拒绝。身份认证故障、非 200、畸形回执和超时在调用侧均按不可用处理。
4. AuthorityCheckRequestV1 仍严格要求 tenantId、personId、employmentEpoch、pluginId、grantVersion、action 六个字段。Core 实时核对在职任期、member 和准入版本，只返回单字段 status。Worker 在实际执行前使用独立凭据复核，随后重查本地权限和任务版本。

### 事件顺序、重放及隔离

离职、岗位变更与对应出站事件同事务。独立异步投递循环只在事务外访问回环 API。持久化回执前宕机可按原始字节和新 JTI 重投。连续三次失败触发告警，退避从 1 秒递增至 5 分钟。语义冲突立即告警并暂停自动重试。办公服务的本地管理对象提供 `replayOfficeEvent(eventId)`，只将未签收的指定事件重新置为待投递，不向浏览器开放。

| 当前投影与事件 | 处理结果 |
|---|---|
| 同租户、同 eventId 和摘要 | 返回原回执，同 ID 不同摘要返回 409 EVENT_CONFLICT |
| 旧任期 | 200 ignored_stale_epoch，只记回执与审计 |
| 已离职同任期再变岗 | 409 EPOCH_REVOKED，不恢复身份 |
| 同任期的旧准入版本 | 200 ignored_stale_grant，保留较新授权 |
| 同版本且角色集合相同 | 200 already_converged，保留换票已创建的会话和领域授权 |
| 同版本角色冲突 | 409 GRANT_CONFLICT |
| 更高版本或离职 | 撤销旧会话及授权、取消在途任务、递增 authz_version 并落回执 |

换票与事件分别使用 exchange- 和 event- 前缀的 kid 及独立 Ed25519 密钥。媒体只配置分开的公钥信任集。API、Worker、网关主体查询与销售代理凭据均须不同。私钥和服务凭据分别放入受控目录（0700），文件权限 0600 或更严，不进 core.env 或员工目录。办公网关只向员工进程传递运行所需的允许项。共用 Unix 用户的旧部署仅靠文件模式无法隔离，启用前需采用独立账户或核准的服务管理器预打开 root 私有文件方式，验证描述符已关闭且员工实际无法读取。Windows 联调不替代 Linux 文件权限及进程隔离验收。
