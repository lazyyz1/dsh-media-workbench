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
