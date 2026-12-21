# 一视频一档 v2.4 标杆契约

2026-12-19 定稿的知识库采用平铺 01–10。2026-12-21 批准选项 A。每个租户的每片仅有一个正式目录和一份 canonical 正式档。05_一视频一档与 06_每日投流总账在企业内部公开完整投流复盘，采用 company_internal_full_v1。employee_safe_v1 用于脱敏输出，禁止为同片补建另一个正式档或在原目录切换阅读范围。访问资金的写入主体仍需资金授权。对外写稿始终使用下文的独立白名单。

正式目录、四张表的完整字段名与坐标见 [kb-targets.mjs](../server/feishu/kb-targets.mjs)。space_id 必须为十进制字符串。目录按审核结果选择 duanzong_b（段局教培 B 端）、duanzong_c（天工少年 C 端）或 shanshi_b（山石 IP），同时校验父节点与父文档。DZ-261211-01 官方标杆及 02、03 人工档的片号、节点和文档登记到代码和数据库保护清单，禁止接管、改名、写块、上传或替换图片。新增保护项写入 protected_feishu_resources，跨租户生效。

## 版式与来源

默认 layout_version 为 `v2.4-benchmark`。[定位契约](../shared/contracts/dossier-v2.mjs) 保留 20 个锚点、六章、两个四列网格、五张图、八张宽度合计各为 800 px 的原生表。DZ-261211-01 只供比对色板、信息密度和层级。表格位置按 2D 的八表约定。旧版绑定返回 `layout_migration_required`，不得原地强升、重建或另开正式档。

三行结论区按评级使用绿色奖杯、黄色灯泡或红色警告。四个独立 KPI 槽位分别为蓝、绿、紫、橙高亮卡，每张在 grid_column 内以单个段落的三段富文本呈现灰色标签、主题色粗体主数及灰色副指标。自然流或受限投影使用蓝色眼睛图标，正文、图表和自由文本同步过滤金额及关键字。顶部身份证表 5 行 4 列，每行两对键值。底部紫色灯泡区包含保护说明和用于手工批注的末段 text，整个锚点永久 protected=1。

| 表及锚点 | 列宽 px | 内容 |
|---|---|---|
| 1 top.identity | 115 / 285 / 115 / 285 | 无表头。编号与评级、出镜账号、流量、业务与产品、日期、规格、声画体检、视频入口、标签、复盘状态 |
| 2 sec1.funnel | 125 / 135 / 185 / 145 / 210 | 五阶数据，十格 Unicode 进度、效率与信号。分母为零或缺数显示待核 |
| 3 sec1.profile | 125 / 275 / 125 / 275 | 无表头。完整投影分列现金、微信豆金额和豆数，受限投影保留互动与来源口径 |
| 4 sec2.story | 88 / 92 / 240 / 190 / 190 | 时间码、红橙蓝紫绿五幕、金句与画面、说服作用、复用方法 |
| 5 sec3.craft | 120 / 92 / 294 / 294 | 检查维度、诊断图标、实测值、优化动作。已测仅表示有观测 |
| 6 sec4.formula | 180 / 620 | 黄卡与开场、举证、引导 |
| 7 sec4.actions | 160 / 640 | 主责与行动汇总，表外独立原生待办「【主责】 行动内容」 |
| 8 sec5.sales | 140 / 120 / 300 / 240 | 仅匿名追踪去重新增、有效咨询、非目标与待核、成交与衍生 |

每批按整棵子树拆分，至多 100 个后代。富文本按字素切分，回读拼接全部 run，指纹涵盖人工样式、卡片色板和子块。评级或流量方式切换只请求更新对应卡片和文字，回读不符停止。实机前须在隔离目录验证租户对卡片样式更新、列宽和嵌套的支持。

| 章节 | 规则 |
|---|---|
| 01 效果漏斗与投流画像 | 固定指标行与 sec1.profile。自然流不适用项显示「不适用」，缺数显示「待核」，零保留。脱敏档正文和图表均过滤金额与财务词。 |
| 02 关键帧与五幕叙事 | 四帧和五幕时间、画面、作用。图片必须经授权且无敏感内容。 |
| 03 拍剪质量体检 | 检测项、画面与声音实测值。 |
| 04 爆款公式与下条迭代清单 | 本轮行动表与按永久 action_id 绑定的原生待办。 |
| 05 匿名销售质量与衍生追踪 | 仅匿名汇总及受控衍生片号，不接收客户原话。 |
| 06 原稿、口播逐字稿与同步记录 | 原稿、听写来源、证据、版本和同步状态。protected.boss_note 只在初始化时创建，永久禁止改写。 |

剪辑随视频卡片上传的转录文字稿为主链路。服务端先核实指定剪辑、片号、视频版本和上传授权，传入 videoCard，其 tenantId、videoId、version 必须与档案一致，transcript.uploadedBy 必须等于 assignedEditorId，正文取 transcript.text。兼容服务端已核验的 editorTranscript。原视频 videoUrl 仅允许服务端 approvedOrigins 中的 HTTPS 来源，带查询参数、凭据或片段的链接拒绝投影。缺稿时可使用人工录入 transcript 或已有的豆包转写 doubaoTranscript。正文分别标注「剪辑上传稿」「人工录入」「豆包转写」，未提供时标「待核」。不自动触发 ASR 或付费调用。上传接口和人员指派仍由制作流程负责。原稿和逐字稿先对全文过滤再按字素拆分文字元素，单稿最多 30000 个 UTF-16 码元。敏感主稿不降级展示备用稿。

## 数据

parseHaitun 解析明示标签或单行字段对象，parsePlans 处理同窗订单行。微信豆只取标注为金额的值。总播放、加热浏览与付费播放独立。reconcileSnapshots 以账号、计划、素材、来源和周期分组，daily 按 UTC+8 切日。同一时刻相同记录只留一次，有冲突或回退拒绝。latest 是最近累计值。delta 需至少两次观测且首条是明确基线或对应字段为零。不同组不得直接叠加。

添加成本为消耗分除以添加人数，四舍五入到分。点击转添加分别除以点击人数和点击次数，客资产出率除以总客资，空耗率用空耗分除以消耗分，百分数保留一位。每万付费播放添加数与每千付费播放元成本保留两位。零分母、缺数返回 null。混投仅取对应素材明细。

## 生成与外发

V4.1 Flash 的 video_story_analysis 输出为 JSON 对象。schema 固定 xsj.video-analysis.v2，recommendations 为非空数组，每项必须含 role、action、evidence_id。可选 verdict 对象和 hypotheses 数组中的观察仅含 text、evidence_id。validateAiDossierOutput 与 validateAiAnalysisOutput 共用严格契约。服务端在生成、提交及重放时复核本租户本片同版的四帧与活跃稿，拒绝未知字段、verified_facts、越权指令、敏感文字和资金结论。核实事实由服务端另行生成。

ad_snapshot_extract 仅受理登记的单素材截图，平台和计划必须匹配，字段值为非负安全整数或缺失，保留可见单位和千分比矩形。requiresConfirmation 必须为 true。截图不可直接进入正式档和 06。policy_risk_review 只读取审核激活的 09 与可选 08。风险逐项绑定规则、原文、来源、等级和建议，另做确定性字面匹配。09 不可用时返回 compliancePass=false、blockedReason=BANNED_WORDS_UNAVAILABLE，阻止写回。08 只能给 advisoryOnly 建议。所有结果均无终审权和广告操作权。

buildExternalWritingBrief 接收 videoId 和 skeleton 标签数组。只映射 question、contrast、demonstration、example、summary、next_step 为固定文案，未知项丢弃。返回 referenceId、skeleton、reminders，人工预览后才能外发。自由文本和原始证据不出域。

## 建档与增量同步

服务端调用 syncDossierToFeishu，传入 db、client、dossier、target、actor、assertAuthorized。可注入 rasterizer。dossierKind 固定 canonical，projectionPolicy 默认为 company_internal_full_v1。target 从注册表取值并附加 tenantId。actor 必须含 tenantId 和 personId，完整投影还需 canViewFunds。assertAuthorized 必须核验当前任职、岗位、项目、业务线、作品、账号、字段和实际读者 ACL，只有明确返回 true 才执行。父文档和目标文档另验编辑权。

dossier 包含 tenantId、videoId、version、mode、businessDate、approvedTopic。业务日期由审批端按 UTC+8 提供 YYYY-MM-DD。标题为 MM-DD｜审核主题，清理控制字符、规范化 NFC，截取前 48 个字素。同租户同目录预留发生碰撞才加「（片号）」。人工改名后继续使用已绑定 ID，不反向改名。metrics 为单素材观测，craft 含 durationSec、fps、lufs、peakDb、cuts、silenceSec。story 为五幕 startSec、visual、purpose，frames 为四个含 png 缓冲区和 timeSec 的对象，sales 仅使用 total、valid、invalid、pending、won。额外内容字段见 [渲染器](../server/feishu/dossier-renderer.mjs)。

1. 先持久化 INTENT_CREATED、TITLE_RESERVED、CREATE_DISPATCHED。明确返回双 ID 即写入 REMOTE_CONFIRMED，逐项回读核验后 BOUND。已发出而未知或进程中断进入 CREATE_UNKNOWN，禁止第二次建页、扫描同名认领或按片号接管。只有明确未发送或明确拒绝才允许重新调度。
2. 运维或验收官独立核验操作、目标、真实双 ID 和页面归属后，服务端调用 confirmUnknownDossier，另传 operationId、nodeToken、documentId 和可信 verify 回调，明确批准才经 MANUAL_REVIEW 绑定。普通同步无此权限。人工核验不能覆盖历史绑定或非空人工页面。
3. 同步租约 180 秒，按代次、持有者及到期时间在短事务中校验。逐批回读，每批最多 100 个后代块，图表为 1600×920 PNG。图片上传、替换前须有 readDoc 验证的文档归属。超时按原块 ID、修订号与期望哈希对账，未确认的上传禁止重发。
4. 行动项最多 12 条，缺 action_id 时用岗位和安全文本的稳定摘要。新增 ID 插入新块，退出本轮的旧块保留历史并解除管理。已完成项按原 ID 及完成文本锁定，改义返回 completed_todo_preserved。人工编辑、评论未知或受批注保护时停止相关更新。布局不兼容返回 layout_migration_required，必须单独评审迁移。
5. last_attempted_video_version、last_observed_revision 跟踪尝试与回读。只有全部回读成功且无冲突、评论可判定才推进 last_complete_video_version、last_complete_revision 和 last_complete_plan_hash。partial、失败和不兼容布局均保留上次完整记录。

## 多维表格

服务端传入经审核的 schema（字段元数据数组，含 field_name、type 和枚举 property.options 的 name）及逐次验权的 assertAuthorized。通过客户端完整分页，按固定字段名唯一匹配，类型与选项必须一致。不得拿本次拉取的线上结果直接充当审批基线。当前仓库没有线上类型和选项的验收证据。禁止浏览器传入目标坐标、字段定义、授权回调或审批结论。

| 表 | 操作与业务键 |
|---|---|
| 03_视频编号与发布总台账 | syncBitableRecord 使用 targetId 03，按 tenantId、videoId。 |
| 06_每日投流总账 | targetId 06，按 tenantId、platform、accountId、planId、businessDate、ledgerScope。记录名称含日期及键摘要。消耗与空耗来自整数分，单净客资成本按净客资人数计算，展示 CPM 以展示次数为分母。投放复盘备注留给人工。 |
| 08_盯盘与止损加投尺子 | refreshRules 使用 ruleKind pacing_rules，只读建议，禁止启停广告。 |
| 09_平台违禁词与防封避坑库 | ruleKind banned_words，只读。无有效快照时阻止自动合规放行。 |

双总账的 source 是有版本的完整服务端投影，字段映射见 [bitable-sync.mjs](../server/feishu/bitable-sync.mjs)。新建先落库 UUIDv4 client_token。回读同一业务键唯一记录、record_id 和受管字段摘要后才确认。每次更新先核对前次版本与摘要。1254291 或限流仅在回读证实未应用时使用原令牌有限重试，最多三次请求。重复行、删行、人工改写和未确认的创建冻结对账。禁止按同名行盲绑、删除或重建。

规则表传入 ttlMs、review 回调。FETCHING → SCHEMA_VALIDATED → CONTENT_VALIDATED → REVIEWED → ACTIVE。列漂移、空表、数量下降超过一半、疑似指令注入、读取失败、无权限、过期分别按原因记录 SCHEMA_DRIFT、INVALID_CONTENT、REFRESH_FAILED、ACCESS_DENIED、STALE。候选异常不覆盖健康版本。readActiveRules 核对时效、目标与内容摘要，过期版本不得兜底。业务方仍需执行实际合规检查。

## 隔离实机验收

仅验收官显式授权后独立执行。先在受控环境登记 MEDIA_FEISHU_TEST_REGISTRATION，值为含 spaceId、archiveNodeToken、parentNodeToken、parentObjectToken 四个字符串的 JSON 对象。要求知识库根下的 99_历史归档及其专用空子目录，参数必须与登记一致。不得传入归档根、生产目录、正式表或受保护资源。需要已授权的 CLI 用户身份、中文字体和可用的光栅化工具。

```sh
node scripts/verify-feishu-v2-live.mjs --confirm-live-feishu --space-id <id> --parent-node-token <token>
```

第一轮新建 TEST-LIVE-001 并回读，第二轮模拟批注、勾选与增量变更，第三轮幂等重跑并核对修订号，第四轮在本地拦截标杆片号，不向标杆发请求。只在全部通过后返回测试页地址。内存验收库不可跨进程恢复，失败后须保留现场并人工对账。电脑和手机端另验中文排版、宽表、图片和评论。
