# 一视频一档 v2

顶区给出片号、结论与授权可见的 KPI。下列六节顺序固定，20 个定位点完整定义见 [契约源码](../shared/contracts/dossier-v2.mjs)。其中 19 个可供投流模板更新，protected.boss_note 永久只读。自然流另排除消耗和广告定向，保留独立自然观测。飞书按阅读权限分文档，任何写入需先核实版本、ACL 和批注。

| 节 | 内容 |
|---|---|
| 1 | 结果、趋势、漏斗与适用的定向 |
| 2 | 时间码、关键帧与叙事 |
| 3 | 拍剪手法 |
| 4 | 可复用结构、下一条验证动作与主责 |
| 5 | 匿名销售结果、衍生作品 |
| 6 | 原稿与听写、证据和交接版本 |

## 数据

parseHaitun 解析明示标签或单行字段对象，parsePlans 处理同窗订单行。微信豆只取标注为金额的值。总播放、加热浏览与付费播放独立。reconcileSnapshots 以账号、计划、素材、来源和周期分组，daily 按 UTC+8 切日。同一时刻相同记录只留一次，有冲突或回退拒绝。latest 是最近累计值。delta 需至少两次观测且首条是明确基线或对应字段为零。不同组不得直接叠加。

添加成本为消耗分除以添加人数，四舍五入到分。点击转添加分别除以点击人数和点击次数，客资产出率除以总客资，空耗率用空耗分除以消耗分，百分数保留一位。每万付费播放添加数与每千付费播放元成本保留两位。零分母、缺数返回 null。混投仅取对应素材明细。

## 生成与外发

V4.1 Flash 输出为 JSON 对象。schema 固定 xsj.video-analysis.v2，recommendations 为非空数组，每项必须含 role、action、evidence_id。可选 verdict 对象和 hypotheses 数组中的观察仅含 text、evidence_id。证据来自本片允许集合。validateAiAnalysisOutput 校验成功返回 true，否则抛错。核实事实由服务端另行生成。

buildExternalWritingBrief 接收 videoId 和 skeleton 标签数组。只映射 question、contrast、demonstration、example、summary、next_step 为固定文案，未知项丢弃。返回 referenceId、skeleton、reminders，人工预览后才能外发。自由文本和原始证据不出域。

## Batch 1C 写档

`buildDossierV2Plan(dossier, { visibilityTier })` 返回 sections、childrenId、descendants、images、anchors 和计划摘要。每个锚点带原生块、内容哈希及保护标志。full 投放档有 20 个锚点、8 张满宽表和 5 张图。sanitized 创作档与 organic 自然流均省略 top.kpi.spend 和 sec1.targeting，用播放补足 KPI。未知数值显示待核，零保留。金额仅从非负整数分复算。自由文本含疑似金额、密码或敏感联系信息时不展示，创作档与自然流自由文本中含数字时保守显示待核。匿名销售只读取已核实的汇总计数。

同步输入由服务端组装。必填 tenantId、videoId、version、mode，版本须与 videos 一致。metrics 使用计算器同名字段，craft 包括 durationSec、fps、lufs、peakDb、cuts、silenceSec。story 为五幕的 startSec、visual、purpose。frames 为四个含 png 缓冲区和 timeSec 的对象。sales 仅取 total、valid、invalid、pending、won。模型内容须通过 evidenceIds 校验。授权方负责保证输入关键帧已经过审且可在目标档位使用。

`syncDossierToFeishu` 接收 db、client、rasterizer、dossier、target、actor、assertAuthorized、visibilityTier。target 包含 tenantId、visibilityTier、spaceId、parentNodeToken，父节点须为可编辑的知识库文档。actor 至少含 tenantId 与 personId，full 要求明确 canViewFunds。assertAuthorized 必须用服务端授权与实际读者 ACL 核对目标，返回 true 才可继续。客户端另验父文档及目标文档编辑权限。不同租户和档位不能共用父目录，禁止用隐藏块隔离。

- 本地绑定和回执按租户、片号、档位隔离。同一任务范围加租约。仅允许按本库的随机创建意图恢复未确认节点，禁止按标题直接接管旧页。
- 首次分批写 descendant，回读核对整棵块树和修订号。图表为 1600×920 PNG，显示宽度 800。依次尝试 rsvg-convert、resvg 和 Windows 无头浏览器。浏览器仅渲染本地生成的 SVG，不读取用户窗口。
- 增量更新只改发生变化的文本元素与原图片块。Todo 仅换文字。老板区永久跳过。评论查询使用 need_relation，解析嵌套位置并保护所属锚点。无法确认评论、人工改写、块结构或身份冲突时保留远端并返回冲突或停止。
- synced 需要完整回读。partial 表示存在冲突、批注未知或部分写入失败，failed 表示建档未完成。超时先回读。原请求可凭原始计划继续，远端无可确认节点、已发出但无令牌的素材上传等情况需要人工对账。禁止盲目重发或清库。结构变化如新增行动行需单独评审，当前不会自动删建。

## 隔离真写验收

仅由验收官在沙箱外运行。使用已登录的 lark-cli.cmd 用户身份、专用测试目录、可用的中文字体与光栅化工具。确保可读写测试目录并能查询权限、评论与文档元数据。命令中的占位值由验收官在本机替换。

```sh
node scripts/verify-feishu-v2-live.mjs --confirm-live-feishu --space-id <id> --parent-node-token <token>
```

每次运行使用内存库和带时间戳、随机标识的 TEST-LIVE-001 新子页。脚本模拟一次老板批注、一个勾选和一条局部评论，再完成增量同步与幂等重跑。只有所有断言通过才输出测试页 URL。第二和第三轮应各保留同一条评论冲突，第三轮修订号不变。实机核对电脑与手机的表格宽度、中文字体、高清图、四帧与批注。失败时先核对本次新页，再决定下一步。重新启动脚本会开始独立验收，不会删除或接管旧页。
