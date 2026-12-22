# 方案 D 与运行边界

中立契约先行，新媒体独立运行，公共能力渐进剥离。办公底座管理租户、员工、任职周期、统一登录和插件准入。新媒体只持有已验签主体的投影，使用独立 SQLite 维护领域授权、作品、任务、审计与回执。禁止连接销售库、导入销售代码、按姓名认领、独立员工 OAuth 和按员工启动 Harness。销售管理员没有隐含准入权。

| 批次 | 责任与验收边界 |
|---|---|
| 1A | 本仓原生 Node.js 24 持久化、身份验证、事件接收、权限与最小 HTTP API |
| 1B | 办公侧提供插件注册、登录、双层 CSRF、服务认证、实时复验、持久事件投递与告警。双仓离线联调，生产入口默认关闭 |
| 1C | 本仓原生六节写档器，离线故障注入与独立实机脚本。真写、电脑和手机目视均须单独验收 |
| 1D | 01–10 平铺知识库注册表、canonical 正式档、投流双总账同步、只读规则快照与 v2 连续迁移。仅离线验收，默认无消费者 |
| 2A | v3 独立库、受控提取码、对象授权与只读探查。仅离线验证，不启动外部任务 |
| 2B | 拍剪交接、剪辑版本、审片、发布、账务候选区与写稿参考 |
| 2C | 不可变对象、受控分片与回放、持久消费者及本机 FFmpeg 离线验收 |
| 2D | 剪辑文字稿直喂三任务、费用预占与对账、可选取音、单档及双总账离线闭环 |
| 3 | 办公同源四页工作台、受控聚合、规则回读、分片与回放代理、离线浏览器及真实网关回环验收 |
| 后续 | 真实云端、计费凭据、飞书手机与生产部署验收 |

## 进程

- Cordis 的 index.mjs、cordis.patch.yml 和 plugin/client 仅声明导航。重复 apply 无副作用。运行时为 external-web。公司角色为 member、access_admin、board_reader。只有 member 可换取本工作台会话。业务角色见 manifest.domainRoles。
- 浏览器经 Caddy 到办公网关 127.0.0.1:3083 的 /media 与 /media/*，再由网关转发给回环 API。公网屏蔽探针及内部路由，去除所有外来身份头。网关另须剥离客户端 Authorization、Cookie、内部断言和 CSRF 证明，验证办公会话后才可构造新请求。
- createMediaApiServer(config, { db, authorityClient }) 仅构造，start 才监听，close 仅关闭自建连接。内部 HTTP 与业务 HTTP 的凭证不可互换。
- Worker 独立启动、停止，默认空载。worker/dossier-authorization.mjs 的 createDossierJobGuard 供显式执行器注入，核对任务、任期、岗位、项目、业务线、账号、作品版本、资金字段与目录 ACL，每次写前在线复验。默认 CLI 不装配外部写档。显式启用时仅已批准、与本人任期和片号版本匹配的作业可进入写档流程。
- Linux 模板依赖 dsh-media 服务账户、Node.js 24 与独立环境文件。仅写 /var/lib/dsh-media 与 /var/cache/dsh-media。上线前验证服务用户无法读取销售资产和密钥，禁止将服务密钥传给员工子进程。

## 配置与探针

MEDIA_HOST 只接受 127.0.0.1，MEDIA_PORT 为 0 到 65535 的十进制整数，默认 3460，测试用 0。能力开关只接受 true 或 false，默认 false。须具备对应全部凭据，每项 8 到 4096 个可见 ASCII 字符。

| 开关 | 对应变量 |
|---|---|
| MEDIA_STORAGE_ENABLED | MEDIA_STORAGE_ACCESS_KEY、MEDIA_STORAGE_SECRET_KEY、MEDIA_STORAGE_BUCKET、MEDIA_STORAGE_REGION |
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
2. 设置 MEDIA_DB_PATH 后独立执行 `npm run migrate`。空库依次执行 001、002、003、004。已有 v1、v2、v3 库从下一版连续升级到 v4。表数依次为 13、21、47、48。逐版本独立同步事务，校验连续版本、逐条建表、索引和触发器定义、外键和完整性。失败仅回滚当前版本。旧 dossier_bindings、dossier_blocks、external_receipts 由只读触发器冻结，禁止自动迁移或认领旧双档。文件库使用 WAL、FULL、外键和 5000 ms 忙等待。内存测试使用 SQLite 的 memory 日志。
3. 启动 API 后核对两个探针、签名负例和跨租户负例。版本不符、回执不全或目录不可写时停止切换。回退时停写并保留现场，恢复已验证的完整副本及对应程序，重新对账外部结果。新库首次上线失败可切回无库骨架。禁止自动删表或回放未知结果的写请求。

## Batch 2A 数据与授权边界

### v4 业务事实

[004 迁移](../server/db/migrations/004_crew_display_labels.mjs) 仅新增 crew_display_labels，授权维护的姓名或代号按租户、员工 ID、任期绑定。没有有效标签时只显示 ID。OfficePrincipalV1 仍为 13 字段，标签不参与授权或派工。

[003 迁移](../server/db/migrations/003_production_pipeline.mjs) 新增 26 张 STRICT 表，保留 001、002 的表定义和数据。所有业务主键和外键均包含租户。`videos` 继续保存永久片号、项目、业务线、主账号和作品版本。各阶段各自记录状态。未建卡的历史作品仍支持已授权的摘要与写档，不自动补派人员。

| 范围 | 约束与使用方式 |
|---|---|
| 作品与稿件 | `video_number_sequences` 按租户、DZ/TG/SS、UTC+8 的 YYMMDD 递增，取号和写入作品须在同一事务，序号至少补足两位。`video_cards` 独立保存指派、母片、单变量、归档与发布策略。排期日期用 YYYY-MM-DD，空值保持 NULL，开剪分钟区间左闭右开。`manuscript_revisions` 保存稿件史，`remake_requests` 追溯母片与子片，`external_brief_exports` 绑定稿件修订、作品版本、脱敏载荷摘要、预览及批准记录。后续导出服务还须执行独立白名单和版本复验。 |
| 交接与上传 | `shoot_handoffs` 每版独立 handoff_id，旧版先作废再建新版。`upload_sessions` 持久化分片、有效期、会话和授权版本。`cut_versions` 可以先创建空资产引用，再在事务中写入 `media_assets` 并绑定同片同版源片和代理片。已验证的对象版本、摘要、派生关系和规格不可覆盖。回收只记录生命周期，保留历史。 |
| 文字稿与审片 | `transcript_assets` 同片同版优先使用 editor_upload，doubao_asr 仅在另行启用并获准后兜底，每个剪辑版本最多一条活跃稿。`review_notes` 记录时间码、必改项、处理人及豁免依据。`acting_reviewer_delegations` 绑定受托人三项身份版本与有效期。`approvals` 以版本追加终审决定，锁定同一版两项资产及摘要，按操作人和幂等键去重。 |
| 发布 | 001 的账号授权没有平台列，`media_platform_accounts` 将租户内 account_id 永久绑定到单个平台。跨平台同名外部账号须分配不同内部 ID。`publish_tasks` 按片、平台和账号唯一，关联终审与源片摘要。`publish_receipt_revisions` 分开记录实际发布人和代填人，修正时追加更高版本，禁止替换、更新或删除。 |
| 效果与资金 | `performance_snapshots` 按来源、账号、计划、创意和窗口去重。播放、点击、添加人数与次数保留原始值。`financial_metrics` 单独保存整数分、整数豆及方向。未知为 NULL，真实零为 0。exact_video 须有片号，mixed_unattributed 须为空，不均摊。`short_links` 与 `sales_quality_summaries` 只关联匿名归因、汇总数量和来源摘要。入账前还须由业务服务检查基线、冲突、倒退及窗口重叠。 |
| 费用与任务 | `project_budgets` 以项目和月份约束预占与结算总额。`ai_jobs` 记录批准、预占、提交意图、回读、对账及结算。SUBMIT_UNKNOWN 仅可进入 QUERYING 或 RECONCILIATION_REQUIRED。`ai_cost_ledger` 只追加，预占、释放、结算分别去重。`worker_jobs` 保存输入快照、授权版本、租约代次、磁盘预占、有限尝试次数和死信。离职或授权换代同事务撤销上传、代审和在途任务，已产生提交意图的付费任务保留预占，转入对账。后续消费者仍须在执行前在线复验、核对范围、写入时比对租约代次。 |

### 受控提取码

[凭据库](../server/security/credential-vault.mjs) 仅供服务端调用。部署时显式注入 `createCredentialVault({ db, keys, keyVersion })`，keys 为按版本索引的受控 Map，每项为独立随机生成的 32 字节 Buffer。轮换时保留仍需解密的历史版本，缺失、长度错误或版本未知均拒绝，无默认密钥。

1. 按已验证身份、当前作品派工及最新交接版本核权。交接表只存清理过的 HTTPS 链接和凭据引用。仅原拍摄人可对已提交的交接调用 `write(actor, { objectType: 'shoot_handoff', objectId: handoffId }, passcode)`，返回 credentialId。改链使用新版交接。
2. `media_credentials` 采用 AES-256-GCM，每次随机 12 字节 IV，认证标签 16 字节。AAD 是按固定顺序对 `[tenantId, credentialId, objectType, objectId, keyVersion]` 做 JSON 编码的 UTF-8 字节。库内另存 AAD 的 SHA-256。替换租户、交接、版本、密文或标签均拒绝。
3. 仅当前指定剪辑可通过 `read(actor, { objectType, objectId, credentialId }, consume)` 读取当前有效交接。成功提交审计后才向可信同步回调提供短时 Buffer，结束时清零，禁止复制、外传、记日志和自动打开链接。此内部方法不返回明文，不得直接挂接 HTTP。`credential_access_audit` 在同一事务内记录 granted 或 denied，失败操作回滚到保存点后提交拒绝审计，审计失败则拒绝交付。禁止更新、删除与替换访问历史。

#### 2026-12-22 第 32 条方案 B

- 原拍摄人仅能在单片或批量交接、补链时一次性录入。密码框不回显、不持久化，提交即清空。失败保留片号、当前版和无敏结果，按页最多 50 行，未知结果先回读。仅接收百度个人盘 `pan.baidu.com/s/<id>` 或 `/wap/init?surl=<id>`、阿里云盘 `www.alipan.com/s/<id>` 或 `www.aliyundrive.com/s/<id>`。仅 HTTPS，原始主机、路径和参数严格校验，不支持显式端口或转义。百度可剥离短字母数字 from、shfl=shareset 和已核实的 PC 尾注，提取码为四位 ASCII 字母数字。非生产显式 offline 或 TEST- 夹具才允许 example.invalid。旧污染记录须由原拍摄人补交并重新接收。
- 仅指定剪辑本人可在 `/media` 主动调用 `POST /media/api/v1/videos/:videoId/handoffs/:handoffId/access`，正文仅 `{rawVersion}`。两层来源与 CSRF 校验，必需 Idempotency-Key，`requireAuthorized` 以 handoff.access 和 sensitive=true 在线复验。写事务内按当前会话、任期、双版本、账号、项目、岗位、活动卡和最新交接重验。必须 status=accepted、accepted_by_editor_id 与交接和卡片 assigned_editor_id 均为本人，且卡片 assigned_shooter_id 与交接 shooter_person_id 一致。原拍摄人、非指定剪辑、管理岗位、待接收、作废、离职和撤权均不得领取。
- 专用库同步 `read` 在事务内重验净链和凭据。v3 成功审计要求真实凭据外键，无码交接首次领取时单独加密封存净链指纹，后续核对，补链一并撤销。缺钥或密文异常拒绝。成功的 credential_access_audit 以租户、主体、动作与幂等键的摘要防重，目标摘要覆盖任期、授权版本、片号、交接及版本。重复键返回 409，不重放。可归属的拒绝另留 denied，审计失败不交付。禁止通过 writeOperation 或任何审计明文字段保存响应。
- 审计提交后才在同步回调组装 `{shareUrl,passcode?}` 并立即清零明文字节。no-store。每次主动领取使用新键。页面只短暂展示，外站须用户二次点击，隔离 opener 和 referrer，禁止预取、自动打开、自动复制、写地址栏、日志或浏览器存储。手动隐藏、切片、隐藏页面、pagehide 或 60 秒到期清除。已看见的内容无法撤回，外部链接失效需网盘侧办理。普通列表与详情永不返回 shareUrl、passcode 或 hasPasscode。
- API 专用开关 MEDIA_API_CREDENTIALS_ENABLED 默认 false。启用须提供 MEDIA_API_CREDENTIAL_KEY_FILE、MEDIA_API_CREDENTIAL_KEY_VERSION，可用 MEDIA_API_CREDENTIAL_HISTORY_JSON 指定历史只读密钥。预检与就绪仅返回布尔检查结果，Worker 不配置任何凭据库密钥。


### 服务端对象授权

`/me` 只供身份展示与导航，沿用顶层 actor 字段和岗位摘要。其 canViewFunds 只表示至少一个范围有资格。每个业务请求必须重新从会话取得主体，调用 [objectPolicy](../server/auth/object-policy.mjs) 取得该对象的 `allowedActions`。客户端传入的角色、旧探查结果和内部阅读权均不能授权。敏感写操作另需在线复验和事务内重查。

| 操作 | 服务端判断 |
|---|---|
| 基础范围 | 在职 member 的 employmentEpoch、grantVersion、authzVersion 与当前主体一致。岗位和账号授权须同租户、项目、业务线、有效期和授权版本，作品限定须命中。默认主账号，其他平台账号须命中该作品的真实发布任务，仅开放对应账号范围。 |
| 拍剪与审片 | 拍摄仅交片、补链。指定剪辑按最新链接接收，接收后上传成片与本人当前版文字稿。最新精剪进入待审状态后，指定审片岗、同版有效代审或 boss/ops 可批注。版本指定人优先于卡片指定人。代审双方均复核当前范围。必改项未关闭时不授予 review.approve。 |
| 发布与资金 | 领发和执行须同时符合卡片与任务的发布策略、最新有效终审和逐平台账号授权。editor_publish 限指定剪辑，ops_publish 限 boss/ops，mixed 允许两者。资金读、写、确认及入账限有该账号资金权的 boss/ops/media_buyer。admin 无默认权限，任一有效拍摄或剪辑岗位均阻断资金。查询时先隔离资金表，再用 `stripFinancialFields` 按允许字段递归投影。 |
| 外部操作 | boss/ops 可预览、导出获批参考和触发写档，批准仅限 boss。08 和 09 快照分别检查 rules.08.refresh 与 rules.09.refresh，限持有项目级岗位的 boss/admin。归档或撤权冻结后仅保留获准读取。操作资格不替代载荷审批、目标 ACL 与外部服务开关。 |

本阶段仅提供数据约束、内部凭据库、权限判定和只读接口。COS、ASR、AI、飞书及 Worker 消费均未因迁移启用。

## 1D 读写边界

2026-12-21 批准选项 A。05_一视频一档采用单目录 canonical 唯一正式档，与 06_每日投流总账同用 company_internal_full_v1 企业内部完整投影。employee_safe_v1 继续用于受限展示。内部可读不扩大写档、审片、导数或规则修改权限。逐次按任职、岗位、项目、业务线、对象、账号和字段复核，离职与权威不可用均拒绝。服务库资金物理分表，整数分和整数豆分别建模。除第 32 条两项交接例外外，浏览器不接收提取码，始终禁止密钥和客户隐私进入浏览器，外部写稿始终走独立脱敏白名单。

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
| GET /media/api/v1/me | 返回最小主体版本、domainRoles、canViewFunds 和 navigation。无本地授权返回 403，不含业务对象或金额 |
| GET /media/api/v1/videos/:videoId/access | 仅探查当前权限，返回 videoId、projectId、businessLine、accountId、domainRoles、canViewFunds、allowedActions。可用 platform 与 accountId 选择任务账号，cutVersionId、publishTaskId 进一步限定目标。无效会话 401，本租户无该片 404，无权 403 |
| GET /media/api/v1/videos/:videoId/summary | 返回本租户授权作品的片号、版本与总播放。所有角色均不返回账务 |
| POST /media/api/v1/videos/:videoId/dossier/sync | 负责人或运营，正文 `{"version":1}`，Idempotency-Key 必填。网关校验浏览器来源与 CSRF 后传精确 Origin 和 X-CSRF-Token，后者为完整 Authorization 头值的 SHA-256 小写十六进制摘要。相同请求返回原任务，冲突 409 |

敏感动作即时 POST AuthorityCheckRequestV1。结果只接受单字段 status。VALID 后再验本地权限，INVALID 清理对应会话，UNAVAILABLE、超时、格式错误或无客户端均返回 503 SERVICE_UNAVAILABLE。无历史授权宽限。

shared/ 保持纯函数。排期按 UTC+8 本地分钟，区间左闭右开。交接按 rawVersion，share.passcode 只在受控内存中使用，禁止直接投影交接对象。

### Batch 1B 办公准入和回跳

办公 Core 与办公网关均须显式设置 `OFFICE_MEDIA_ENABLED=true`。默认值为 `false`，关闭时不发票、不启动个人实例。办公域只代理 `/media` 和 `/media/*` 到网关，拒绝外网探针、内部接口及媒体 WebSocket。电脑扫码、手机同窗飞书授权继续使用办公登录，回跳只允许本地业务路径，查询串随目标保留。网关对未登录文档返回 401 和办公登录入口。Batch 3 起网关回源读取工作台页面，安全子路径保留登录回跳。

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

### Batch 2B 生产、文字稿主链路与账务状态机契约

- 所有写路由挂载于 `/media/api/v1/*`，严格校验 `application/json`（拒绝重复 JSON 键与 `Content-Encoding`）、精确 `Origin`、`X-CSRF-Token = sha256(Authorization)`、`Idempotency-Key` 与 `sensitive: true` 实时权威复验；所有网络与异步校验均在 `BEGIN IMMEDIATE` 写锁之前完成。
- 生产与排期：`POST /videos` 按 `destinationId`（`DZ/TG/SS`）+ UTC+8 日期原子领号；`PATCH /videos/:videoId/schedule` 仅负责人可改且左闭右开防同剪辑冲突；`POST/GET /videos/:videoId/manuscripts` 保留全版本稿件史并拦截密文标签。
- 拍剪分离交接：`POST /videos/:videoId/handoffs`、`POST /handoffs/batch`（逐片隔离）与 `POST /videos/:videoId/handoffs/:handoffId/accept`；`parseHandoffLink` 拆出 `cleanUrl` 后由 `createCredentialVault`（AES-256-GCM）将提取码密文落入 `media_credentials`，补链原子废止旧接收与旧凭据。
- 成片与剪辑文字稿主链路：`POST /videos/:videoId/cut-reservations`、`POST /videos/:videoId/cuts`、`POST/GET /videos/:videoId/cuts/:cutVersionId/transcript`（`shared/parsers/transcript.mjs` 解析 `.srt/.vtt/.txt`，强绑定 `cut_version_id` 且默认标记 `asrSkipped: true` 跳过云端 ASR）。
- 精剪审片与双指纹终审：`POST/PATCH .../review-notes`、`POST/DELETE .../delegations`（限时限版代审）、`POST .../approve`（零未解 `must_fix` + `source/proxy` 双资产与双指纹原子锁）、`POST .../revoke-approval`（原子冻结 `video_cards`、`cut_versions` 与待发 `publish_tasks`）。
- 多账号发布与账务候选区：`POST /videos/:videoId/publish-tasks`、`POST /publish-tasks/:taskId/claim`、`POST /publish-tasks/:taskId/receipt`（只增不改 `publish_receipt_revisions`）；`POST /imports/ad-candidates` 严防科学计数法损坏 ID、昵称认领、公式注入与微信豆/客资口径混用；`POST /imports/ad-candidates/:snapshotId/confirm` 核验累计基线与倒退冲突（`conflict_halted`）；`GET /videos/:videoId/performance` 对无资金权角色不查资金表并经 `stripFinancialFields` 物理剔除金额。
- 单变量二创与外部写稿参考：`POST /videos/:videoId/remakes` → `approve` → `spawn`；`POST /videos/:videoId/external-briefs/preview` → `approve` → `export` 强绑定作品版本、稿件修订号与摘要，源变更自动 `invalidated` 并返回 `409 BRIEF_STALE`。

## Batch 2C 存储、消费与媒体处理

### 启用与信任边界

使用 v4 的 48 张表和既有触发器。默认导入、反复 apply 与空配置 Worker 启停均不打开数据库、不写文件、不请求网络、不启动定时器。API 与 Worker 独立注入同一专用媒体库各自的连接。API 启动不迁移数据库。开发和测试显式注入 `createLocalStorageAdapter({ root })`，其目录只放隔离数据，支持分页、故障注入、版本锁定和区间读取。未注入且云能力未启用时，存储路由拒绝执行。

`cos-nodejs-sdk-v5` 以 `3.0.0` 精确锁定在 `optionalDependencies` 和 npm lockfile v3，保留 Cordis 入口对普通依赖和开发依赖均为空的约束。需要云适配时安装锁文件中的可选包。仅 [tencent-cos.mjs](../server/storage/tencent-cos.mjs) 在显式构建时加载 SDK，调用官方签名与 XML 编解码方法。传输由服务端单次 HTTPS 请求负责，默认超时 30 秒，最多 8 个并发请求，支持取消，拒绝重定向，无 SDK 自动重试和主机切换。缺 SDK、密钥、桶、地域或有效对象版本均拒绝，禁止查找默认凭据。配置对象及探针不返回密钥。

`MEDIA_STORAGE_ENABLED=true` 且配置上表四项后，由 `config.createStorage()` 构建。须使用独立服务凭据和开启版本控制的专用桶。仅接受 `https://<BucketName-APPID>.cos.<Region>.myqcloud.com`。可选 `MEDIA_STORAGE_ENDPOINT` 必须与推导值完全一致。同地域智能内网沿用标准源站，拒绝 `cos-internal.*`、HTTP 及任意其他主机。真实地域路由、桶策略及权限须单独验收。

### 上传与回放

路径均以 `/media/api/v1` 为前缀。写入沿用 2B 会话、精确来源、CSRF、幂等键和实时权威复验。除二进制 PUT 外，请求体使用 JSON。存储调用与权威复验在 SQLite 写事务之外，入库时重新检查本地权限、版本和会话状态。

| 路径 | 请求及约束 |
|---|---|
| `POST /uploads/sessions` | 输入 `videoId`、`cutVersionId`、`cutVersion`、`expectedSizeBytes`，可带 `videoVersion`、`partSizeBytes`、`assetKind`。仅原交接获指派且已接收的剪辑可对当前未绑定的 `uploaded` 预留版本上传 `source_video`。分片默认 8 MiB，可设 8 至 16 MiB，最多 10000 片。服务端生成 `tenants/<tenant>/videos/<video>/cuts/<cut>/<kind>/<uuid>`，会话 24 小时有效。 |
| `POST /uploads/sessions/:sessionId/parts` | 输入 `sessionVersion` 和 `partNumbers`，单次最多 8 片，多片文件禁止一次签完。每片有效期最多 60 秒，签名绑定标准桶 Host、对象键、上传 ID、片号和精确 Content-Length，尾片按余数计算。 |
| `PUT /uploads/sessions/:sessionId/parts/:partNumber/:ticket` | 将原始字节写到返回的 URL，必须提供精确长度。COS 签名中的 q-ak 留在服务端，一次性票据只允许本会话的指定片。请求经 API 中转，部署须计入上传带宽、请求体限制和网关超时。重复请求仅在原键和字节相同时返回已有回执。 |
| `POST /uploads/sessions/:sessionId/complete` | 输入 `sessionVersion`。忽略客户端 ETag，逐页检查号序、长度和服务端 ETag。先登记 `completing`，仅服务端调用合并。HTTP 200 仍须解析 XML，错误、缺 ETag 或缺版本一律停止并回读。已有有效回执且 HEAD 暂时失败时，原幂等键可重查同版本。无有效回执冻结待核。实际大小与版本一致后，`completed`、审计与 `media.process` 入队在同一事务提交。 |
| `POST /uploads/sessions/:sessionId/abort` | 输入 `sessionVersion`。主动中止和 `reapExpiredUploadSessions(db,storage,now)` 均先按桶、对象和上传 ID 调用 Abort。清理函数由受控调度显式调用，失败保留现场。 |
| `GET /uploads/sessions/:sessionId` | 返回本人会话及任务状态，成功后返回源片和代理片编号。剪辑沿用 2B 的 `POST /videos/:videoId/cuts` 绑定双资产并指定审片人，Worker 无批准权。 |
| `POST /videos/:videoId/cuts/:cutVersionId/playback` | 首签传 `{}`，续签传 `{ "handle": "..." }`。指定剪辑、当前授权审片人或管理岗按原版本复验。绑定主体及任期、片号、剪辑版、代理资产和对象版本。有效期 120 秒，过期后 60 秒内仅可复验续签。旧版永不自动指向新版。 |
| `GET /playback/:handle`、`HEAD /playback/:handle` | 受控回放仅提供 verified 代理片。支持 200、单字节区间 206、尾部区间及越界 416，HEAD 只返回元信息。按 2 MiB 分块读取，逐块验证版本、区间、长度与本地授权，异常中断响应。 |

短时 PUT 票据和回放句柄仅驻留当前 API 进程，进程重启后须重新申请。多实例需将相关请求路由到同一实例。日志禁止记录票据、句柄和签名 URL。授权变更或离职会取消在途任务并撤销未终结上传，重新入职不能继续旧操作。

资产删除仅有受控服务函数。`requestAssetDeletion` 和 `executeAssetDeletion` 均要求显式批准、当前对象范围的 admin 岗位和在线复验。未归档、保留锁、在审、终审历史、源片或代理片引用、派生依赖、发布、效果证据和在途任务均阻断删除。`pending_delete` 可在 7 天内由 `restorePendingAsset` 恢复。到期复核并登记执行意图后仅删除指定版本，保留资产行和审计。结果未知时冻结待对账。磁盘压力不会触发资产删除。

### Worker 与错峰

显式构造 `createMediaWorker(config, { db, consumerEnabled:true, handlers:{ 'media.process':handler } })` 并调用 `start()`。`handler` 由 `createMediaProcessingHandler({ db,storage,workRoot,ffmpegBin,ffprobeBin })` 创建，`workRoot` 为已存在且独立的可写目录。可单次调用 `runOnce`。默认命令保持空载。`stop()` 停止轮询并等待在途任务完成。

1. 抢占在 `BEGIN IMMEDIATE` 内计算 `availableWorkspace = actualFreeBytes - systemReserveBytes - salesReserveBytes - SUM(running.disk_reserved_bytes)`。实际空间取工作目录所在卷，系统和销售各默认预留 2 GiB。每项预占输入字节、512 MiB 代理、32 MiB 音频、12 × 8 MiB 帧、128 MiB 临时峰值和 64 MiB WAL。默认重任务并发 1。`salesBusy`、可用内存低于 512 MiB、压力达到 0.85 或空间不足均暂停新重任务，轻查询可继续。
2. UTC+8 左闭右开。21:40 至 22:40 保护切日，阻止重转码和批量抽帧。03:10 至 04:30 保护备份，阻止重转码和全量备份。预计运行区间与保护窗相交即不启动，默认预计 20 分钟，跨午夜同样判断。
3. 输入快照校验 SHA-256，任务开始和阶段间按 media-worker 服务身份复验任期、授权版本、项目、业务线、账号、交接和剪辑版本。输入摘要与 Multipart ETag 均不能代替文件摘要。失权取消并审计。默认 60 秒租约，每三分之一租期续租。每次领取递增代次与尝试数，写回校验 owner、代次、有效期和快照，受 `fence_worker` 保护。过期任务下次抢占前回收。失败按秒指数退避，最长 300 秒，默认 3 次后进入 `dead_letter`，保留错误码与时间。
4. 每次外部派生写入前，在有效租约下记录对象编号与内容摘要。重启后已记录的输出须回读原对象并核验全部字节。未知结果不得盲目重传。资产集合、验证回执与成功状态一次提交。未确认对象保留供核对，禁止直接删除。

### FFmpeg 与离线验收

仅用 `execFile` 和参数数组执行受控二进制，子进程环境不继承服务凭据。输入限本地 file 协议、MOV/MP4 或 Matroska/WebM 容器。默认最多 2 线程、4 轨、单边 4096、总像素 4096 × 2160、时长 3600 秒，任务时限 20 分钟。硬体检要求声画流、解码、旋转与时长合格，并对完整字节计算 SHA-256。

处理器在分片落盘时流式计算一次源摘要，源只探测一次。要求单视频、单音频且各流时长已知，保留独立 validateSourceVideo。转码在单进程内共享一次输入解码，第一路同映射双流无截短 null 见证，第二路有尺寸上限的代理。校验退出码、错误输出、progress=end、见证帧数与代理帧数及各轨时长，代理必须再完整解码。按源时间基透传帧时序，保留 60 fps 和 VFR，仅审内容和时间码，不做 HDR 到 SDR 转换或色彩终审。长转码每 10 秒串行复验权威、租约和恢复冻结，失败中断并清理。旧输出意图的摘要不符时须人工核对，禁止覆盖或重传。

`proxy-720p-h264-aac-v1` 按显示方向将短边缩放至 720，长边按比例取偶数，输出 H.264、AAC、yuv420p、零旋转。写入 faststart 后独立解析顶层 Atom 长度，要求 moov 在 mdat 之前，再通过 ffprobe 和解码复验。代理片与候选 JPEG 帧均记录版本、配方、来源与文件摘要。`extractAudio64k` 可单独生成并验收 64 kbps AAC/M4A，不启用 ASR。每任务独立临时目录，成功、失败、撤权均在 finally 清理。

`npm.cmd run check` 排除依赖树。`npm.cmd test` 使用隔离 SQLite、回环 API、本地存储、模拟 COS 响应和本机 ffmpeg/ffprobe。lavfi 现场合成两秒声画视频及旋转样例，无外部素材。缺少工具会直接失败。真实 COS、办公网关转发、生产磁盘与资源阈值另行验收。

## Batch 2D 费用、复盘与单档同步

沿用 v4 表、触发器、工作流写事务和 2C 消费租约。没有新增启动行为。AI、ASR 和飞书默认关闭。下列两个 POST 都在 `/media/api/v1` 下，沿用会话、精确 Origin、CSRF、实时权威复验和 Idempotency-Key。只有同时持有相应范围资金权限的 boss 或 ops 可以操作。响应只返回标识、版本和跳过状态。

| 路径 | 请求与约束 |
|---|---|
| `/projects/:projectId/ai-budget` | businessLine、accountId、budgetMonth（YYYY-MM）、budgetFen、version。项目级授权，初建 version=0，后续须匹配当前版本。预占和结算也推进预算版本。额度不能低于已结算与在途之和。用 GET 同路径追加 `/:businessLine/:accountId/:budgetMonth` 实时复验后读取额度、在途、已结算及版本 |
| `/videos/:videoId/cuts/:cutVersionId/ai-jobs` | videoVersion、cutVersion、budgetMonth、tasks。每项含 task、estimatedFen、approvedLimitFen。按 UTC+8 当月审批并在同一事务写入 ai_jobs、worker_jobs 和审计。可传已确认单片日窗 snapshotId 和匿名 salesSummaryId |

1. `video_story_analysis` 与 `policy_risk_review` 成组审批。只有缺稿才允许同时批准 `doubao_asr`。截图任务 `ad_snapshot_extract` 可以独立或随组运行，ad 包含 assetId、platform、planId、creativeId、businessDate，仅接受已授权同版 ad_screenshot 和明确的单素材日窗。审核前由业务方确认外发范围及图片无敏感内容。
2. 生成的 worker_job_id 绑定租户、员工、任期、岗位授权版本、项目、业务线、主账号和作品版本。输入快照仅保存任务与证据引用、指纹、剪辑版、稿件和规则版本等。工作流响应的 jobs 给出各独立费用单号。任务按原键重放，参数变化拒绝。禁止用新幂等键自动补单。
3. 截图只通过 2B 候选导入写入 performance_snapshots 和 financial_metrics，由持权人员使用既有确认接口裁决。首次无已确认日窗时只写 05、03。确认后可在同一审批端点提交空 tasks、reuseWorkerJobId（首次成功任务）、snapshotId 和未变的版本字段。仅同一授权人及相同证据、稿件和规则可重用原分析。表格投影版本单独递增，无需修改文字稿或再次购买模型服务。
4. 03 的发布日期取同版发布回执，缺失时写 null。06 只取逐笔授权的单片已确认 daily 来源，不将累计值、候选或混投写入日账。同日多计划时不把整片去重新增算给单个计划。现金分与微信豆分均已知时才汇总，缺失的展示次数不拿付费播放替代。同步进入 partial 或未知状态时停止后续步骤并保留原绑定和回执。详见[版式与写回契约](dossier-v2-contract.md)。

### 费用预占与对账

[费用服务](../server/ai/cost-ledger.mjs) 用 BEGIN IMMEDIATE 串行核对估价、任务批准上限和月余额。reserve 为 debit，按项目月份增加 reserved_fen。每笔提交先持久化唯一 provider_job_id，只有本次成功新建意图的执行者能调用付费提交。

```text
APPROVED → BUDGET_RESERVED → SUBMIT_INTENT_RECORDED
  → SUBMITTED / SUBMIT_UNKNOWN → QUERYING / RECONCILIATION_REQUIRED
  → SUCCEEDED / FAILED / CANCELLED → SETTLED
```

- 原任务重启继续使用原 SQLite 账本。丢包、超时、模型不符和不确定计费保留预占。豆包只查原单。同步聊天接口丢失响应后用原请求号和 queryOnly=true 查询独立计费回执，证据不足则冻结对账。即使费用已核清，也不得凭账单重建缺失的分析或写档。技术 retryable 不授权付费。权威拒绝或离职取消未提交任务，已有提交意图进入对账，服务端核实后才能结算。
- 部署方注入受信只读 `readCharge({requestId,jobId,model,signal,...})`，10 秒超时，必须返回匹配 requestId、confirmed=true、outcome 和 settledFen。不得从模型输出推算实际扣费。成功后原子转实耗、释放差额并提交已验证结果。只有 FAILED 或 CANCELLED 且 uncharged=true、settledFen=0 才全退。结算及释放分别唯一，确认冲突或超限保留原账。人工对账走同一受控服务的 settle，禁止通过浏览器或模型声明账单。
- 金额只进费用表。审计保存模型、证据、状态与摘要。通过校验的非账务模型结果保存在服务专有 workRoot 下的不可覆盖 .result 文件，SQLite 保存摘要并在重试时复核。文件与数据库一起备份、限制服务账户访问，缺失或不符拒绝重放，禁止重新计费。

### 受控执行与媒体取源

- 对准备写档的片，显式构建 `createMediaProcessingHandler({db,storage,workRoot,dossierFrames:true})` 获取四帧，保留原 JPEG 版本和时间。飞书前由本机 FFmpeg 转 PNG。仅在需要准备兜底音轨时另传 audio64k=true，登记专用 AAC/M4A 派生资产。媒体预处理不会调用 ASR。
- 剪辑上传 SRT、VTT 或 TXT 后，核对活跃来源、指派、版本、上传回执、正文 SHA-256、分段和时长。TXT 保留未知时间。存在剪辑稿直接 asrSkipped=true，不预占转写费。损坏、过期或冒用稿件拒绝处理。无稿才允许已批准的 `volc.seedasr.auc`，使用同一请求号调用 bigmodel/submit 和 bigmodel/query。
- `createAsrSource({db,storage,authorityClient,origin})` 的 handle 仅挂载到显式配置的 HTTPS 取音网关，禁记请求路径、完整 URL 与凭据，禁止代理探针或内部接口。独立 256 位随机凭据只在内存登记 SHA-256，最长 15 分钟，限 2 并发、128 次请求、3 倍音频字节。仅允许 GET、HEAD 和单区间，按不可变对象版本分块读，每次复核在职与任务范围。多次拉取须路由到同一进程，重启丢失凭据后只查原单。
- `loadConfig` 只按各自 MEDIA 开关及专有密钥提供 createAI、createASR 工厂。DeepSeek 请求模型固定 deepseek-flash，接口为 /v1/chat/completions，支持纯文本与最多四图，JSON 对象返回并核验模型名。固定 HTTPS 域名、禁重定向、每客户端最多四并发，响应流按字节限制。供应商错误正文不入日志。
- 显式向 `createMediaWorker` 的 handlers 注册 `'dossier.sync':createDossierPipeline({db,storage,workRoot,config,ai,asr,readCharge,client,schemas,approvedOrigins,assertAcl})`。schemas 按 03 和 06 提供已批准元数据，assertAcl 逐次验证目标的企业读者范围。每阶段复核租约、权威与证据，规则变化或风险命中中止外写并审计。独立 1D outbox 入口不构成付费批准。
- 默认测试只使用隔离 SQLite、回环 HTTP、真实本机 FFmpeg、合成素材与注入式模拟供应商。实机前另验模型名称与多图支持、供应商鉴权和账单、取音网关、飞书卡片更新能力、企业 ACL、双表字段与电脑及手机视觉效果。

## Batch 3 办公同源工作台

### 请求和数据边界

办公入口保持默认关闭。网关在每次请求先查 Core 的有效任职和 member 准入，不走销售宽限或个人实例。API 的 [静态白名单](../server/web-assets.mjs) 只把安全页面路径映射到同一份 HTML，模块与样式逐项列名。页面和资源同样要求短会话及在职成员资格。未分配领域岗位的成员只能加载外壳，业务查询拒绝。网关只在 HTML 中替换唯一的 CSRF 占位符，回传同一证明的响应头。文本响应检查内部令牌，不透传上游 Cookie。页面使用同源 CSP、nosniff 和 no-store。

### 从拍剪到档案

- 新建作品可标记 existingFootage、shootSession。交接复用仅限明确选中的同一场次、同一项目、账号、拍摄与剪辑。旧接收作废前再次确认。生产历史只包含授权片号关系和版本节点。
- 工位支持同版视频与字幕合并提交。视频校验后才确认送审，角色或版本变化立即停止。初剪可留参考意见并标记本人已看，精剪终审后按账号逐条派发。批注保存时间和万分比坐标，不保存屏幕内容。
- 单片投流使用已确认且可归属的日记录，待审稿禁止导入及确认。历史补录保留来源。销售按追踪码接收汇总，独立自然流按账号和日期确认。单片接口 insights 需实时核权。导入表格不执行公式，截图只在本地供录入时查看，记录指纹。授权云端证据继续走受控资产。
- GET archive-options 读取项目当月预算、可用数据和本人授权进度。POST archive-approvals 显式选择 snapshotIds、salesSummaryIds、organicReportIds，每类最多 100 条。审批与执行分开，archive-cancel 只撤销本人尚未派发且从未执行的审批。规则、源版本、任职与证据按当前记录复验。既有模型分析可复用时禁止在此入口重复购买，费用待核时不得发起新审批。
- 作品与档案保持一一对应。03 展示所选计划的累计播放，跨日、跨计划不去重。05 保留逐项来源和记录，06 按平台、账号、计划、日期、账务范围分别回读。重复账务键拒绝整次提交。多份匿名汇总不合并为去重人数，同账号日多个计划不分摊净客资。自然流不叠加到计划播放。同步进度与覆盖范围分别展示，新增报表不自动改变旧审批。
- GET creative 在播放器权限和当前精剪通过后才返回同版的字幕片段、时长和技术测量值。只有成功归档且结算摘要与本机私有结果一致时才展示建议。解析结果文件时 API 的 archiveRoot 应指向可信的工作目录，未配置则只显示同版可核对的证据。模型和飞书依赖仅由可信部署装配，演示替身不进入发布包。
- 转码在原有解码过程中测量平均帧率、综合响度、真峰值、场景变化及静音时长。设备需要安装包含 ebur128、scdet、silencedetect 和 metadata 的 FFmpeg。静音素材的响度与真峰值保留未知，老素材不补造指标。

### 分岗工作台与路由计数

按 HTTP 方法和路径模板组合计数，GET 和 HEAD 分开计。媒体 API 的 77 条浏览器业务路由中，[工作流表](../server/routes/workflows.mjs) 注册 73 条（GET 23、POST 44、PATCH 3、PUT 1、DELETE 1、HEAD 1），[API 主入口](../server/api.mjs) 单独处理 GET me、GET summary、GET access、POST dossier/sync 共 4 条。另有 3 条内部服务 POST 和 2 条回环 GET 探针，合计 82 条。页面外壳与 53 项精确白名单资产另计。

| 浏览器入口 | 操作与查询 |
|---|---|
| `/media` | 岗位首页、制作管理、周排期和作品库。按篇送审，明确退稿、批准派拍、临时现场拍摄、补链、交接与发布分工，单片档案及非财务写稿操作逐项核权。 |
| `/media/studio` | 预留成片、上传与续传、校验后显式绑定、文字稿、审片、临时代审、终审与撤权、发布回执及追加更正。 |
| `/media/ads` | 有资金权时读取获授账号的候选、停账与确认记录，分别展示金额、豆数及平台和销售口径。提供日报核对、视频表现、单片复盘、二创和经授权的同步进度。 |
| `/media/rules` | 展示 05 三个业务目录的逻辑映射及 08、09 健康状态。仅按单项授权显示只读刷新。 |

[浏览器入口](../frontend/main.jsx) 通过 [原版适配接口](../server/services/original-workbench.mjs) 获取办公身份、navigation、canViewFunds 和当前工作台可见的内容。写入前按动作复核身份。直达无权页面也会先拦截。每项操作使用对象当前 allowedActions，服务端独立重新鉴权。输入与选择只存在当前界面，刷新后按服务端记录恢复，URL 仅用于路由和查询过滤。所有下列路径的前缀为 `/media/api/v1`。

- 普通导稿在 POST /videos 中传 manuscriptRequired=true 与单篇 contentMarkdown，建卡与第一版稿件同事务。现场即拍显式传 false，旧版建卡和在途数据保留原契约。新二创按 remake.spawn 回执开启独立审稿。交接后锁定必审稿件。
- POST /videos/:videoId/manuscripts/:revisionNo/review 校验版本、审批权限及最新稿件，退稿须说明理由。POST /videos/:videoId/handoffs/:handoffId/reject 仅允许指定剪辑退回可处理的原片。POST /videos/:videoId/cuts/:cutVersionId/request-changes 绑定当前精剪版本和审片权限。普通批注与明确退改分开，后者把任务交回剪辑。
- GET /videos/:videoId/cuts/:cutVersionId/preview 仅显式离线的受信本地存储可用，单独验证播放授权、当前版本、有效交接、派生证据和摘要。仅在视口内按需读取，无权降级为图标，不发起云存储请求。
- 档案启用需向 createMediaWorker 显式传入 dossier 依赖，并向 API 提供可信的 dossierAvailable 就绪回调。POST dossier/sync 通过 dossier.dispatch 审计关联已批准的 worker_jobs 与 outbox_jobs。无审批时返回 approval_required。网页通过 archive-approvals 进行费用和数据范围审批。保留原 ai-jobs 接口。成功要求正式档案回读与 pipeline.complete 双重证据。未装配时兼容原排队接口，不消费、不付费，网页禁用同步。
- `GET /me` 仅在本人当前任期有安全标签时增加 displayName，否则省略该键。OfficePrincipalV1 和旧列表、详情、summary 保持原契约。姓名仅用于纯文本展示。
- `GET /workbench/videos` 只接受可选的单个 destinationId。`GET /workbench/videos/:videoId/detail` 不接受查询参数。二者均先校验会话、任期和对象读取权，再过滤账号任务、历史修订和有效委派。只从可见对象提取引用，批量匹配同租户、员工、当前任期、在职状态、member、grantVersion、authzVersion、岗位、项目、业务线、账号、作品限制、过期和撤销条件。没有指定人员查询入口。
- [姓名投影](../server/services/person-labels.mjs) 把 personLabels 放在具体卡片、成片、委派、终审、稿件、批注、发布任务及修订上。每个字典仅对该记录有效，不从父对象借用。同一人在当前派工可显示姓名，在历史记录无法证明任期时仅显示短 ID。代审终审可用关联委派的任期复核。现有普通稿件、批注作者及解决人、实际发布人和记录人的历史操作缺少任期证据，均保守降级。
- 工作台 latestCut 和详情各版本带 openNoteCount、openMustFixCount、sourceBound、rawBindingStatus、approvalId、approvalDecision、actingForReview。只比较同片同版本预留审计中的 rawVersion 与最新交接，得到 current、stale 或 unknown。列表不含批注正文、存储键、播放句柄或交接凭据。补链保留原成片、终审和回执，交接独立处理。失配时屏蔽旧版上传和文字稿入口，后端仍复验 STALE_HANDOFF。已发进度按当前终审与可见有效任务统计。
- 直达 `/media/studio#video=<videoId>` 使用单个严格片号指针。先验 /me 与页面权限，再精确匹配工作台列表并复核详情片号。指定片号失效时停止，不选择其他作品。切片、切版和离页销毁播放及待处理请求。片段不发往网关，重新登录可能需要重新选片。
- 抽屉和 Tab 独立管理取消信号。仅点击后调用专用交接领取接口。关闭、切换、页面隐藏、权限拒绝或满 60 秒立即移除凭据并中止请求。显示期间每 5 秒通过只读工作台详情复核派工、当前交接与授权，超时 4 秒，失败即隐藏。服务端没有推送通道，撤权以浏览器收到的拒绝或复核结果为准。此检查不会再次领取。
- 投流四格以当前授权、北京时间起止日期（含首尾）、confirmed、daily、exact_video 为准。资金只计 debit，按安全整数分计算，豆数量另计。累计、混投、收入与调整分别披露。播放和添加注明计划口径，不推算自然播放。销售只列当前作品逐日逐账号记录，缺失与显式零分开，部分缺失只附已知小计。流程卡按日期统计所有可见状态。

- `GET /projects/:projectId/lines/:businessLine/accounts/:accountId/crew-options` 要求项目级 video.create，拍摄、剪辑和可选审片分别过滤，不默认首人。二创基于已批准母片并复核 remake.spawn 及建卡权限。
- `GET /videos/:videoId/cuts/:cutVersionId/reviewer-options` 要求当前剪辑、最新可绑定精剪、对应交接与已验证资产，候选限 acting_reviewer、ops、boss。`GET /videos/:videoId/cuts/:cutVersionId/delegate-options` 要求当前待审精剪的 delegation.write，仅返回 acting_reviewer，排除本人和有效重复委派。三类接口均在线复验调用人，no-store，从本地当前有效授权交集按字段最多返回 200 个 personId 和可选 displayName。提交前仅对选中人员做在线复验，事务内重核同版任期与权限。列表和详情不广播名单。
- `GET /videos/:videoId/manuscripts/:revisionNo` 依原 video.read 范围按需读取单版正文。页面校验片号、作品版本、修订号，使用 pre.textContent 和 pre-wrap，禁止预取和解析 HTML 或 Markdown。
- `GET /videos` 仅接受可选的单个 destinationId。返回获授权作品卡、排期、当前交接与成片状态、发布任务摘要、同步状态，以及可用的项目级操作范围。每个附属账号都再按真实任务核权。
- `GET /videos/:videoId/detail` 读取稿件修订、成片及活跃稿元数据、未失效代审、批注、终审决定、回执历史、二创及写稿参考状态。交接只返回版本、时间和状态。飞书从正式绑定、远端操作和 outbox 状态组合进度，部分成功只投影冲突锚点和原因，不发送原始远端响应。写稿参考使用预览审计中的白名单重建并核对摘要。无资金权的详情不调用效果和资金查询。
- `GET /imports/ad-candidates` 先验证主体资金资格，再按片号和账号核权。混投按快照审计保存的原项目与业务线复核。仅通过后读取独立分录。未确认、停账、已确认分开表示，已拒绝记录不进入候选区，若有已授权拒绝记录则另返 rejectedDates，只含逐条业务日期供流程计数，不查询其资金明细。截图候选仅接受已有授权证据编号和人工核对的数据行，不调用模型。
- `GET /rules/center` 不写库。最新快照过期、目标不符或内容完整性错误时按异常展示。刷新使用 `POST /rules/:ruleKind/refresh`、空 JSON 对象、来源、两层防伪证明和幂等键。仅接受 pacing_rules 或 banned_words，分别复验 rules.08.refresh 和 rules.09.refresh。开启飞书并向 API 显式注入 ruleReader 的 client、schemas、review、assertAuthorized 和 ttlMs 后，复用原有快照审核流程，外部仅调用 listFields 和 listRecords。缺配置返回 503 FEISHU_DISABLED。没有自动改表或投放动作。

### 媒体传输

分片 PUT 必须匹配会话、片号和票据路径，检查同源 Sec-Fetch-Site、Origin、CSRF 和幂等键，网关与 Caddy 单片上限 16 MiB。普通 JSON 请求继续限制为 **16 KiB**；仅对显式白名单的五类中等文本 POST 路由放宽对应限额（剪辑文字稿 `POST .../transcript` 与海豚导入 `POST /imports/ad-candidates` 2 MiB、批量交接 `POST /handoffs/batch` 512 KiB、稿件与二创派生 `POST .../manuscripts` / `POST /remakes/:id/spawn` 256 KiB），其余接口一律保持 16 KiB。浏览器和 API 共用 [文字稿解析核心](../shared/parsers/transcript-text.mjs)，摘要指纹由服务端生成。新建剪辑稿时，服务端为证据生成 UUID，遇到去除分隔符后含十位连续数字的候选则重新生成，最多尝试八次，避免与敏感电话号码校验碰撞。既有证据编号及模型输出校验保持原样。

桌面最多三片并发，窄屏最多两片。会话进度 GET 返回文件字节数、分片规格、所属成片和已完成片号。开放会话分页回读存储端并校验长度、编号及 ETag，合并后只读持久化清单，不暴露存储票据或 ETag。重选文件必须核对字节数并确认同一源片。PUT 回执丢失先回读，缺片才补签。合并结果不明确时停止并核对。合并和 Worker 成功不等于送审。

回放仅代理单一已核权代理版本。网关对白名单 MP4 头及 200、206、416 状态流式传递，客户端断开和登出中止流。播放器在句柄到期前 20 秒或播放出错时携旧句柄续签，核对片号、成片版和代理资产，元数据加载后恢复时间、倍速与播放状态。

### 验收和未覆盖范围

- Node 24 执行 `npm.cmd run check` 与 `npm.cmd test`。需要本机 FFmpeg、ffprobe 及支持 H.264 的 Chromium 浏览器，可用 MEDIA_TEST_BROWSER 指定 Chrome 或 Edge 路径。测试使用一次性用户目录、回环测试桥、隔离 SQLite 与本机合成素材。浏览器验证 1280 和 375 像素布局、交互、实际解码与无权角色的网络请求。
- 办公仓设置 MEDIA_TEST_ROOT 指向本仓，运行 `node --test tests/office-media-joint.mjs`。该套件另行使用真实办公 Core、网关、媒体 API 与单次 Worker，身份供应商为离线夹具。网关和浏览器分别验证，不要求公网、真实凭据、正式飞书目录或生产开关。
- 上线前仍需验证实际 Caddy 环境、云端对象存储、弱网下 1 GB 源片续传、飞书 iOS 和 Android 真机 Range、长时播放及前后台切换、真实授权目标 ACL 与飞书只读同步。未单独授权时不执行正式写档、付费任务和生产发布。

## Batch 4 · 腾讯云同机隔离与恢复

- API、Worker、在线备份使用独立于销售的账号、库、目录与分角色配置，共用 `dsh-media.slice` 资源上限。入口仍经办公 external-web，生产入口和外部服务默认关闭。host 预检先确认运行身份对销售目录没有读取或遍历权，单元另加路径屏蔽。Node.js 24 启动不迁移。
- 仅显式 `MEDIA_ENV=production` 启用严格 `/readyz`。skeleton 一律 503。检查 Schema 4、运行表和标杆保护、状态目录、分区 Ed25519 校验器、API 权威凭据、必需能力及存储适配。队列只报计数。探针不出网，`/healthz` 只反映进程存活。非生产保留原探针契约。
- `MEDIA_RECOVERY_HOLD=true` 或 stateDir、workRoot 任一处存在 `recovery-hold.json` 时拒绝浏览器写入，保留内部撤权通道。Worker 禁止领新任务，在途任务在检查点复验。生产缺库或 Worker 专属权威凭据时停止消费。已发出的请求仍需按原单查证。
- UTC+8 的 21:40–22:40 和 03:10–04:30 保护窗阻止重任务，轻查询可继续。04:45 加 10 分钟内随机延迟执行在线备份。先用 SQLite backup 取得一致副本，再导出 COS 元数据清单和经结算审计绑定的非账务结果，复核摘要后原子发布。密钥和 COS 版本化实体分别保全。
- 隔离恢复校验文件全集、行数、外键、审片双指纹、结果摘要与标杆，列出未知费用和外写。实际启动禁用外部能力的回环 API 和 Worker 证明冻结。人工对账和显式解锁后方可重新灰度。压测区分本机模拟与指定同机探针，均不能替代真机和云服务验收。

发布前核对[候选清单](release-manifest-v2.md)，按[同机 Runbook](runbook-tencent-cloud-cohost.md)执行预检、四阶段灰度、止损与恢复。30 秒回滚与销售零中断需要现场网关适配及连续探针实证。
