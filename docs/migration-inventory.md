# Batch 0 基线与迁移清单

以下保留 Batch 0 当时的批次记录。方案 D 将身份、网关与原生写档分别列入 1A、1B、1C。表内曾列为 B2 的飞书受管区块能力提前至 1C 验证，完整证据流水线与业务迁移仍按后续批次验收。当前边界见 [架构说明](architecture-v2.md)。

附注标签 frontend-2026-12-18 的对象为 06aa14b31ad73b6347cf0e5485adbf30bf69710c。标签解引用、main 和 feat/media-v2 起点均为 d0bdc3991702cd79e95bed5f00cd0a4780a44cb2。原型包含 121 个前端跟踪文件及 4 篇旧文档。可用 git show 标签名:路径 回查。忽略的本机产物不参与迁移。

五个文件逐项核对共 36 条，PORT 17 / REWRITE 10 / RETIRE 9。PORT 指迁移业务断言，测试目标位于 tests/legacy-contract/，文件后缀为 .test.mjs。REWRITE 需 B1（Batch 1 服务与数据库）或 B2（Batch 2 飞书与证据）重建。RETIRE 表示取消原型机制。

| 序号 | 基线路径与行号 | 原测试 | 处置 | 去向或原因 |
|---|---|---|---|---|
| 1 | frontend/api.test.mjs:8 | 新媒体知识库 · 本地重启、版本、分库和写入条件 | REWRITE|B1 服务库重启、版本冲突、分库与来源校验 |
| 2 | frontend/api.test.mjs:73 | 海豚字段区分消耗、投放额度、人数和次数 | PORT|metrics-and-haitun · 预算与消耗分列，重复不猜 |
| 3 | frontend/api.test.mjs:87 | 销售和付费指标只接收明确标注的数字 | PORT|metrics-and-haitun · 销售与付费播放只取明示值 |
| 4 | frontend/oneFrame.test.mjs:15 | 单标签页仅取一帧，转图片前先释放共享 | RETIRE|取消共享标签页取帧 |
| 5 | frontend/oneFrame.test.mjs:19 | 拒绝桌面、窗口与未知来源，未取图即释放 | RETIRE|删除采集入口及窗口筛选 |
| 6 | frontend/oneFrame.test.mjs:25 | 播放失败时也释放共享，不支持则提示截图 | RETIRE|删除播放与录屏释放流程 |
| 7 | frontend/followUp.test.mjs:5 | 同一条成片的多次发布，分别交接并按来源补数 | REWRITE|B1 发布回执按来源追踪 |
| 8 | frontend/followUp.test.mjs:12 | 历史素材、示例和待判断作品不计入待补指标 | REWRITE|B1 待补指标排除历史、模拟、待判断 |
| 9 | frontend/crew.test.mjs:24 | 默认分工独立，所有样片均指向不同的拍摄人和剪辑人 | PORT|schedule-and-handoff · 显式派工、多人剪辑 |
| 10 | frontend/crew.test.mjs:34 | 拍摄交给指定剪辑，其他拍摄、剪辑、老板均不能冒领交片 | PORT|schedule-and-handoff · 身份校验，提取码独立保管，废止 rawNote 明文断言 |
| 11 | frontend/crew.test.mjs:50 | 退回补链、重新接收、拍摄改链后原接收结果失效 | PORT|schedule-and-handoff · 链接版本、退回重交 |
| 12 | frontend/crew.test.mjs:63 | 同场两条原片分别接收，互不覆盖 | PORT|schedule-and-handoff · 同场独立交接 |
| 13 | frontend/crew.test.mjs:70 | 外部 Agent 返稿按篇识别参考编号，口播不携带编号 | PORT|manuscript-parser · 每篇独立母片引用 |
| 14 | frontend/crew.test.mjs:78 | 团队看板按主责分配，审批中、已完成、取消的片不进在制队列 | REWRITE|B1 主责以外的团队可见范围、审批与取消过滤需服务端授权 |
| 15 | frontend/crew.test.mjs:93 | 交片和退回补链实时切换主责，补链回摄影且进入需跟进 | PORT|schedule-and-handoff · 主责和补链提醒 |
| 16 | frontend/crew.test.mjs:109 | 初剪可看不会重复成为老板的必办，审片和发布随状态交接 | PORT|schedule-and-handoff · 初剪可选、精剪必审 |
| 17 | frontend/crew.test.mjs:118 | 剪辑排期校验分工、交期和同一剪辑时间冲突 | PORT|schedule-and-handoff · 交期与冲突，持久化历史交 B1 |
| 18 | frontend/crew.test.mjs:135 | 周排期跨年和周日边界、已发双端、无时间任务均按原记录展示 | PORT|schedule-and-handoff · 周日、跨年、发布与空排期 |
| 19 | frontend/crew.test.mjs:145 | 未来拍摄优先看稿，拍摄到点才提示交原片，已交后不再提示 | PORT|schedule-and-handoff · 任务提醒按时点切换 |
| 20 | frontend/crew.test.mjs:155 | 排期与周视图的交期跟随审片人，初剪与成片分别标记 | PORT|schedule-and-handoff · 里程碑责任与完成状态 |
| 21 | frontend/crew.test.mjs:164 | 库存按可首发成片计数，缺发布基准不估算天数，撤权和平台审核排除 | RETIRE|取消库存水位 |
| 22 | frontend/crew.test.mjs:174 | 首发时间取最早回执，多平台只计一条，样片按出镜人分组 | RETIRE|取消按出镜人估算库存天数，独立回执仍保留 |
| 23 | frontend/crew.test.mjs:185 | 制作按中位数统计，缺失时间不补零，倒序时间不算总时长 | REWRITE|B1 从事件记录复算合法时长与中位数 |
| 24 | frontend/crew.test.mjs:196 | 返修区分实际退回、普通建议和撤回；明确分类优先 | REWRITE|B2 区分返修、建议、撤回和批注分类 |
| 25 | frontend/crew.test.mjs:210 | 工作日报使用人员 ID 和操作日，不能用相同名字认领别人的工作 | RETIRE|移除个人日报 |
| 26 | frontend/crew.test.mjs:221 | 创作关系用母片和已知来源编号去重；排除自引用、同名误连、示例与未知编号 | RETIRE|移除复杂血缘图，仍解析母片编号 |
| 27 | frontend/crew.test.mjs:234 | 日报保留初剪后的精剪待办，老板可选查看初剪不当成必办 | RETIRE|移除日报，初剪队列见第 16 条 |
| 28 | frontend/crew.test.mjs:239 | 创作图只显示单素材的独立金额，混投及拍摄、剪辑不返回金额 | PORT|metrics-and-haitun · 单素材、混投与资金可见性，撤销图形入口 |
| 29 | frontend/crew.test.mjs:250 | 创作图只在同账号、同统计窗口、同来源时展示首日差值 | RETIRE|取消跨片首日对比 |
| 30 | frontend/单片档案/record.test.mjs:6 | 原声内容按时序连续覆盖整片，10 段均有对应静帧，原稿不伪造 | REWRITE|B2 用真实时轴、原稿缺失与证据关联替代固定图片 |
| 31 | frontend/单片档案/record.test.mjs:17 | 8 人按 41 人和 49 次分别复算，保留原档差异与缺失项 | PORT|metrics-and-haitun · 复算人数与次数、保留原报值 |
| 32 | frontend/单片档案/record.test.mjs:25 | 档案与外部参考都能追到母片，不误带内部金额；示范稿标注参考 | PORT|manuscript-parser · 母片回引，外发白名单另见 dossier-v2-contract |
| 33 | frontend/单片档案/record.test.mjs:35 | 三种改稿方案依次存到隔离知识库，重试不重复，缺失留存时基线为空 | REWRITE|B1 知识条目幂等与基线缺失 |
| 34 | frontend/单片档案/record.test.mjs:52 | 缺失值与 0 分开处理，不能把尚未核对的添加写成无人添加 | PORT|metrics-and-haitun · 缺失与零 |
| 35 | frontend/单片档案/record.test.mjs:57 | 创作索引可定位到台词，拍剪清单和关联稿件按方案导出 | REWRITE|B2 飞书托管创作索引、检查项与关联稿件 |
| 36 | frontend/单片档案/record.test.mjs:69 | 单片导出只含本片投流数据，飞书复盘链接与历史凭证分开 | REWRITE|B2 单片写回、节点与历史凭证隔离 |

## 源码去向

以下路径均相对仓库根目录。

| 原文件 | 新文件 | 迁移范围 |
|---|---|---|
| frontend/拍剪联调/mdReader.ts | shared/parsers/manuscript.mjs | 拆篇、字段别名、表格、分镜、文本归一化与引用隔离 |
| frontend/拍剪联调/cloudUtils.ts | shared/parsers/cloud-links.mjs | HTTPS 单链接、平台、分离提取码 |
| frontend/拍剪联调/ads-ops/haitun.ts、frontend/ad-reader.mjs | shared/parsers/haitun.mjs | 标签与表头、计划去重、分与计数 |
| frontend/拍剪联调/core/metrics.ts、frontend/拍剪联调/core/operations.ts、frontend/拍剪联调/creativeFacts.ts、frontend/单片档案/record.mjs | shared/metrics/calculator.mjs | 累计差分、素材归属、整数约束和复算公式 |
| frontend/拍剪联调/scheduling.ts、frontend/拍剪联调/productionSchedule.ts、frontend/拍剪联调/permissions.ts | shared/domain/schedule.mjs | 角色、交接、排期和主责 |
| frontend/单片档案/record.mjs、docs/dossier.md | shared/contracts/dossier-v2.mjs | 双模式、锚点、证据和外发边界 |

## 完全移除的原型实现

- frontend/ocr-tools/、oneFrame.mjs、screen.js、基于 OCR 坐标的猜数和浏览器屏幕采集。
- frontend/server.mjs 的本机 SQLite 评审接口、knowledge.js、两套 storage.ts、demo.mjs、core/seed.ts、浏览器身份切换、bridge.js 和本机演示数据。
- frontend/build.mjs、index.html、两套 npm 锁及依赖、单片档案下的 offline.jsx 和 export.mjs、单文件 HTML 打包、旧 JSX/TSX 页面与 CSS。
- creativeFacts.ts 的个人日报、库存、复杂关系图与跨片排名，ads-ops 的预览数据和浏览器存储，boss-board 的原型展示。服务端授权、回执追踪与飞书同步按上表重建。
