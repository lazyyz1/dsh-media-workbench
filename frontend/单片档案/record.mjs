// The IDs and the archived facts are immutable. New interpretations are saved separately.
export const id = 'DZ-261211-01'
export const sourceId = 26121101
export const archiveUrl = 'https://example.invalid/wiki/demo-summary'
export const url = '#dossier/'+id
export const title = '示例课 · 家长如何看见课程价值'
export const historic = {
  id,title,sourceId,host:'林老师',account:'示例校区',platform:'视频号',publishedAt:'2026-12-11T14:30:11+08:00',
  product:'AI 线下课程',audience:'30～49 岁教培机构经营者',target:'成功添加通讯录',format:'大屏授课切片 + 车内补录',
  publicUrl:'https://example.invalid/video/demo-01',feishu:'https://example.invalid/wiki/demo-source',
  original:{file:'示例课 · 家长如何看见课程价值.mp4',sizeBytes:155189248,sha256:null,seconds:111.874,width:1080,height:1920,fps:60,codec:'HEVC Main',audio:'AAC-LC'},
  preview:{width:216,height:384,codec:'H.264',seconds:112,sha256:null},
  history:{originalScript:null,shootingCrew:null,editor:null,reviewer:null,reviewRecords:null,publisher:null,driveFolder:null,approvalVersion:null,distributionAllowed:null,remixPermission:null,platformId:null},
  campaign:{source:'合成投放数据',checkedDate:'2026-12-12',observation:'24 小时投放记录',planId:null,budgetFen:32000,spendFen:32000,durationHours:24,progress:100,bidBeans:600,relaxed:true,area:'京津冀等多城',benchmark:'演示定向',plays:45000,paidPlays:40500,clicks:49,clickPeople:41,leads:11,added:8,cpmFen:790,idleFen:1750,reportedCTR:0.12,reportedCostPerClickFen:653,follow:160,share:135,like:19,comment:7,reportedPer10k:2.00},
  missing:{organicPlays:null,retention3s:null,completion:null,averageWatchSeconds:null,validLeads:null,orders:null,revenueFen:null,retentionBySecond:null,attributionBySecond:null},
  technical:{sceneChangeSeconds:[0.05,3.38,28.65,33.47,107.5],sceneThreshold:0.18,silenceThresholdDb:-32,silenceMinimumSeconds:0.4,silences:0,meanLevelDb:-17.7,peakDb:0},
  sourceNotes:['合成案例，媒体为测试图，文案与业务数据用于说明字段。']
}
const ratio=(n,d,k=1,places=2)=>Number.isFinite(n)&&Number.isFinite(d)&&d>0?Number((n*k/d).toFixed(places)):null
export const derived=c=>({
  costPerAddedYuan:ratio(c.spendFen,c.added,.01),
  addsPer10kPaid:ratio(c.added,c.paidPlays,10000),
  clickedToAddedPercent:ratio(c.added,c.clickPeople,100,1),
  addsPer100Clicks:ratio(c.added,c.clicks,100,1),
  visitorsPer10kPaid:ratio(c.clickPeople,c.paidPlays,10000),
  yieldOfLeadPercent:ratio(c.added,c.leads,100,1),
  pricePer1000Paid:ratio(c.spendFen,c.paidPlays,10),
})
export const campaign=historic.campaign
export const result=derived(campaign)
export const stamp=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0')
export const clips=[
 {start:0,end:3.38,frame:'1.5',tag:'开场',name:'把同行压力放到第一句',quote:'隔壁四家店都在改课，家长为什么还选你？',
  visual:'第一帧保留授课现场和大屏。约 0.8 秒左侧出现人物介绍，随后讲师伸手指屏幕。顶部写着「AI 只是工具」。',
  reading:'先点出校长害怕落后于周边机构的压力。听众不需要等讲师介绍完自己，就知道这和自己的校区有关。没有前三秒留存，吸引力仍待检验。',
  write:'开头先说附近同行正在做什么，再问家长为什么选你。同行数量要符合实际。',shoot:'中景同时拍到人和方案，给抬手指屏留出空间。',edit:'在完整的课堂里先找一句有矛盾的话。先听原声再切，不把吸气声截掉。'},
 {start:3.38,end:12.4,frame:'6.0',tag:'举例',name:'把 AI 放进一堂美术课',quote:'今天用一堂美术课举例。',
  visual:'镜头继续停在讲师和大屏，手势从指向屏幕转成按顺序数要点。',
  reading:'先落到美术班，再解释课程有什么不同。20% 和 80% 是讲者在举例，不应存成教研统计。',write:'选一个真实品类，讲清一节课里新增加的动作。',shoot:'补一段孩子从草图到作品的过程，使用有授权或匿名的示例。',edit:'保留提问和回答，把两处百分比分开呈现。'},
 {start:12.4,end:28.65,frame:'21.0',tag:'价值',name:'替家长说出看得见的变化',quote:'画完作品之后，孩子还可以把思路讲清楚。',
  visual:'讲师逐项列举能力，字幕随语音切换，大屏仍在背景。',
  reading:'把“素质教育”拆成四种能力，给校长一套跟家长解释的语言。片中缺少学生作品前后对照，不能据此承诺教学成效。',write:'把能力词换成一个孩子能独立完成的任务。',shoot:'同机位拍清成果，再留一个近景。',edit:'四项能力逐项出现，避免同屏堆四行。'},
 {start:28.65,end:33.47,frame:'32.5',tag:'算账',name:'100 和 150，家长会怎么选？',quote:'两节课，一节一百，一节一百五，你会怎么选？',
  visual:'对白落在家长的判断上。约 00:32.5，字幕出现「你家一堂课150」，讲师配合手势做对比。',
  reading:'让校长带入一次具体的报价对话。这里的 100 和 150 是假设的两种价格，没有实际涨价、续费或成交记录。',write:'先给两个可比的选择，再问“多出来的部分，家长看得见吗？”',shoot:'拍一张匿名的两种课堂交付对照表。',edit:'让观众读完第二个数字再切走。必须保留句尾的问句。'},
 {start:33.47,end:49.7,frame:'46.8',tag:'回扣',name:'四家店的压力，第二次有了理由',quote:'如果四家店的课程都一样，家长自然会比较价格。',
  visual:'先问为什么报你家，再回到同质化和价格战。第 46 秒左右再次出现开场那句话，画面里伸出手指。',
  reading:'第一遍提出风险，第二遍让“落后”具体到课程没有差异、只能比价格。是否该保留两次，要看后续留存数据。',write:'把开场的问题留在稿子里，讲完案例再回答一次。',shoot:'保留讲师抬手强调的完整动作。',edit:'对照片头和这里的原声，确认第二遍前面确实补上了背景。'},
 {start:49.7,end:62.3,frame:'51.3',tag:'观点',name:'区分会 AI 和会用 AI',quote:'让孩子先提出问题，再选一个工具找答案。',
  visual:'画面强调「会AI」和「会用AI」，讲师面对学员解释两者的区别。',
  reading:'回应“有个工具自己问就行”的疑问。但这里还可以实拍同一道问题两种问法的输出差异。',write:'用一句转折回答顾虑，再现场演示一次。',shoot:'单独录屏两份输出，隐去不应展示的内容。',edit:'在“同样一句话”后切到局部，一屏只留一处差别。'},
 {start:62.3,end:80.1,frame:'71.0',tag:'信任',name:'解释谁来把方法做出来',quote:'老师备课时，还需要有人把示范做出来。',
  visual:'讲师仍在大屏前口述团队经验。这一段没有切到团队现场、工单或产量报表。',
  reading:'给出“有人落地”的理由。画面缺少产出证明，人数及效率只能记为本人陈述，不能当作已经核验的经营事实。',write:'用一个人负责哪一步替代笼统的能力宣称。',shoot:'拍同事做方案、核实和交付的连续动作。',edit:'用经核实的匿名成果替代没有来源的放大数字。'},
 {start:80.1,end:94,frame:'89.0',tag:'归纳',name:'把四种能力重新带回校区',quote:'想象、表达、推理、整合，都能从过程里看见。',
  visual:'讲师回顾前文提到的能力，再补充个人经历。',
  reading:'片中列举了四项能力。二次写稿要核对数量，不照搬口误或未经核验的背书。',write:'结尾把前文的要点收成一句可复述的话。',shoot:'补一张能核查的课程清单。',edit:'核对口播和屏幕上的数量；必要时删掉不一致的计数句。'},
 {start:94,end:107.5,frame:'98.0',tag:'筛选',name:'点名想扩张校区的负责人',quote:'如果你也在考虑课程升级，先挑一节课来试。',
  visual:'从课堂内容转到校区扩张、直营加盟和新品类。',
  reading:'片头吸引关注竞争的校长，片尾进一步点到有扩店需求的人。实际添加者是否符合，还需要销售核实。',write:'只选一个要服务的人群和一个能兑现的结果。',shoot:'对镜头说清适用对象。',edit:'这一段与领取入口衔接，保留人群限定词。'},
 {start:107.5,end:111.874,frame:'108.8',tag:'行动',name:'最后四秒切到车内说怎么领',quote:'点左下角，看看这套东西。',
  visual:'约 01:47.5 从大屏授课切到车内红衣近景，视线转向镜头，明确说出“点左下角”。',
  reading:'行动路径明确，资料名却比较宽泛。有人可能只是来领资料，目前没有客户身份或逐秒转化，不能把 8 人都归给这一句。',write:'先核实能交付的资料名称，再说谁适合、去哪领。',shoot:'另拍 4～6 秒近景，留出左下角入口区。',edit:'一句完整指令结束，平台组件遮挡须在发布前真机预览。'}
]
export const creativeIndex=[
 {key:'hook',label:'开场',tag:'同行压力',at:0,idea:'从附近几家店都在用 AI 说起，让校长先想到自己的处境。'},
 {key:'example',label:'举例',tag:'美术课比价',at:29.8,idea:'一节课 100 元和 150 元，家长看到了什么才愿意多付？价格只作举例。'},
 {key:'callback',label:'回扣',tag:'课程差异化',at:45.8,idea:'讲完家长的选择再提四家店，说明课程相似就容易陷入价格战。'},
 {key:'proof',label:'信任',tag:'团队交付',at:70,idea:'讲师提到团队执行能力。下一条可补实际交付过程，具体产量暂不引用。'},
 {key:'cta',label:'结尾',tag:'领资料',at:107.5,idea:'单独录一条近景，明确从哪里领。复用前核对资料名和入口。'}
]
export const findings=[
 {title:'哪些人会停下来看？',short:'附近几家店都在改课，家长为什么选你？',body:'林老师把“另外四家店”这句话放了两次。片头先提风险，美术课举例后再讲价格战。对正在和同行比学费的校长，这比先介绍 AI 更容易代入。',caveat:'缺少 3 秒留存，暂不能判断开场带来的提升。',moments:[0,45.8]},
 {title:'什么让人愿意联系？',short:'先让校长算一笔账，再给出领取入口。',body:'一堂课 100 还是 150，把 AI 的价值放进家长会问的价格问题。最后切到车内，明确说“点左下角”。这解释了如何引导咨询，仍需销售确认来的是哪类人。',caveat:'没有分段转化数据，不能把添加量归到某一秒。',moments:[29,107.5]}
]
export const exercises=[
 {id:'close',title:'只换最后一句',hypothesis:'明确说出资料和适用对象，可能让有校区经营需求的点击者更愿意添加。',keep:'沿用同一版本的前 107.5 秒、封面、时长、资料、入口及投放条件。',change:'片尾改为“做美术课的校长，点左下角，领课堂设计示例。”发片前先核对资料确实可领。',metric:'点击后添加比例',base:'19.5%（8 人 ÷ 41 人）',guard:'同时核实销售有效占比。保持相近人群、出价、时段与完整观察窗，量小不下定论。'},
 {id:'intro',title:'只换开场提问',hypothesis:'把具体的课价问题放在第一句，可能比泛讲同行竞争更快让校长代入。',keep:'保留正文、片尾和投放条件，片头长度保持接近。',change:'只把第一句改为“隔壁一节美术课收一百，你收一百五，家长凭什么选你？”',metric:'3 秒留存率',base:'待补作品后台截图',guard:'必须取得同口径的 3 秒留存率。没有旧版数据时，做同期双版测试，不能用播放量代替。'},
 {id:'new',title:'换个品类写新稿',hypothesis:'保留“同行压力、具体课堂、家长判断、下一步”的结构，换成编程课试一次。',keep:'保留讲课实景与具体品类案例的表达方式。',change:'用孩子如何独立找出程序错误代替美术课价格。换品类是新选题，不能当成单一变量实验。',metric:'点击后添加比例',base:'19.5% 仅作历史参考',guard:'同时看完播和经销售确认的咨询质量。新旧人群可能不同，单独记录结果。'}
]
export const draft={
 title:'同一节编程课，家长凭什么选你？',
 body:'隔壁也教编程，用的还是同一套软件。家长问你，两家到底差在哪儿？\n\n我会给他看两段小车走迷宫的视频。第一段，孩子跟着老师敲完代码，小车走到了终点。第二段，我把一条指令改错，小车在拐角停住了。\n\n这时候先别让 AI 把答案写出来。让孩子自己说，小车本来该在哪儿转弯？实际走到了哪儿？再让 AI 提醒他检查哪一步，最后由他自己改好，跑给家长看。\n\n两段视频放在一起，家长就能看见，孩子遇到新问题时，能不能自己找到原因。\n\n如果你也在做校区课程设计，点左下角，说说你最想让家长看懂的那节课。',
 shot:'桌面俯拍两次小车运行，停在同一个转弯点。屏幕局部展示错误指令和修改结果。讲师对镜头收尾，示例不出现学生身份。',
 note:'前提是能实拍两次小车演示，并确认左下角咨询入口与服务可用。'
}


export const craft={
  '写稿':[
    ['先问家长最难回答的一句','“我为什么要报你家呢？”这句话可以单独当下一条的开场。先想清用户手里的两个选择，避免先讲半分钟技术背景。'],
    ['把比较写进一堂具体的课','同行压力 → 美术课的两种价格 → 家长多看到了什么 → 为什么找你。不能把片中的 100 和 150 写成真实涨价成果。'],
    ['给顾虑一个具体回答','把“会用 AI”改写为动作。例如先让孩子自己找出错误，再用 AI 验证思路。最后只留一个承诺和一个入口。']],
  '拍摄':[
    ['讲师和屏幕同框','讲师多在左侧，右侧留给大屏，固定中景为主。另录一份脱敏屏幕画面，方便后期放大关键步骤。'],
    ['现场试光','画面里屏幕偏亮。试拍时先锁定屏幕不过曝的亮度，再从人物斜前方补光，回放检查脸部亮度和屏幕条纹。实际灯具与滤镜名称无法确认。'],
    ['补录结尾','单独拍 4 到 6 秒对镜近景。说完整领取方式，指向组件前确认发布端确实有入口，镜头两端各多留一秒。']],
  '粗剪':[
    ['保留原声里的问题','从 00:46 附近找同行压力句，回到片头看它如何提前出现；重点保留 00:29 后的价格提问。'],
    ['听节奏，不机械剪静音','原报告在 −32 dB 阈值下未检测出连续 0.4 秒的静默。背景音乐也会影响检测，不能据此说人物没有停顿。'],
    ['把主讲和补录分开管理','01:47.5 左右从课堂切到车里。下一次把领取口播单独留一轨，便于只改一句再发新版本。']],
  '精剪':[
    ['让字在小屏上读得完','顶部固定两行标题，画面中下方是带描边的对白字幕。开场履历卡与大屏文字有重叠，可试短一点的两行介绍和深色底。'],
    ['把可比的数字摆在一起','00:32 附近分开说到两个价格。下一条可以试并列显示，保留“贵吗”的疑问语气，不把假设包装成实绩。'],
    ['用小屏预览核对遮挡','打开播放器下的安全区参考，核对左侧履历、标题和下方入口，再到实际发布端试预览。字体、滤镜和原工程参数没有留档。']],
  '运营':[
    ['看获客，也看人群','单个成功添加 40 元。先请销售按来源补充有效、非目标和待核实的人数，不把 8 次成功添加直接当成 10 个有效客户。'],
    ['先确定比较的是哪种结果','做片尾实验时看点击后添加比例和销售有效率；测试开头时看前三秒留存。没有对应指标就把结论留在待验证。'],
    ['保留实验条件','记录账号、素材、版本、日期、人群、出价、观察时长与同一资料入口。出现混投时只核对可关联的明细。']]
}
export const checklists={
 close:[
 '运营核实领取资料的名字、适用校长和实际入口，确认两版提供同一份资料。',
 '拍摄按原结尾的机位、构图和语速补录，给剪辑交付新旧片尾和原片文件夹链接。',
 '剪辑保留前 107.5 秒、封面和音乐，替换片尾口播与对应字幕，新版本送审。',
 '投手核对两版人群、出价和观察时长，运营对比点击后添加比例，再向销售核实目标客户占比。'
 ],
 intro:[
 '写稿只替换开场，确认课价是举例，正文能接上开场的问题。',
 '拍摄按原机位补录新提问，控制在接近原片头的时长，向剪辑交付素材链接。',
 '剪辑只换前 3 秒左右的提问和对应字幕，核对接话是否自然，新版本送审。',
 '运营先确认两版能拿到同口径的 3 秒留存率。缺历史数据时安排同期比较。'
 ],
 new:[
 '写稿先确认能拍到小车走迷宫的示范，结尾只邀请目标校长咨询。',
 '拍摄补录一组同机位的两次演示和干净的片尾，不露出学生的身份。',
 '剪辑并排展示出错和改好两次演示，检查片头字幕和实际账号的组件位置。',
 '运营核对本轮用的入口和资料，收集 24 小时数据，向销售核对客户质量。'
 ]
}
export function formattedScript(){
 return ['# '+draft.title,'参考案例：'+id,'出镜人：'+historic.host,'口播：'+draft.body,'分镜：'+draft.shot,'发布文案：孩子把程序跑通之后，还能自己找到哪里出错了吗？'].join('\n')
}
export function briefText(x,extra=''){
 return ['请参考下面这条教培口播，围绕一家校区的具体问题，给出一篇可以直接拍摄的新稿。',
 '参考作品　'+title+'（'+id+'）','原片结构　周边竞争 → 美术课举例 → 家长为什么愿意多付 → 用 AI 的方法 → 说明适合谁 → 最后四秒给入口。',
 '可借鉴的做法　先讲校长在意的问题，再展示家长看得见的变化。原片举例中的数字不代表已验证业绩。',
 '原声节选（听写，仅供参考）',...[0,3,9].map(i=>stamp(clips[i].start)+'　'+clips[i].quote),
 '本次任务　'+x.title,'需要保留　'+x.keep,'本次调整　'+x.change,'后续看什么　'+x.metric,
 extra?'补充要求　'+extra:'','请将分析当作假设。不要捏造学员效果、团队业绩、定价、领取资料或联系方式。确保每个镜头可拍。若只改片尾或开头，请给出替换句和剪辑点，勿改动其余正文。',
 '请用 Markdown 输出，每一篇保留以下参考编号，编号不进入台词。','# 选题标题','参考案例：'+id,'出镜人：林老师','口播：','分镜：','封面文案：','发布文案：'].filter(Boolean).join('\n')
}
export function asLesson(exercise,comment,notes=[],revision=0){
 const rate=result.clickedToAddedPercent
 return {key:'dossier-'+id,source:sourceId,published:'2026-12-11 14:30:11',owner:historic.account,title,goal:'paid',demo:false,
   round:1,revision,verdict:'待验证',fact:'24 小时付费播放 40,500 次，41 人点击，8 人添加，点击后添加比例 19.5%。缺留存及销售有效人数，不能确认是开头或片尾造成的差异。',
   action:exercise.change,comment:comment||'',metric:exercise.id==='intro'?'hold3s':'addRate',baseline:exercise.id==='intro'?null:rate,
   priorValue:null,sampleSize:exercise.id==='intro'?null:41,trace:[id],comparable:false,
   proof:{metrics:{addRate:rate},observed:'2026-12-12 核对 · 投流 24 小时',channel:'视频号',source:'飞书历史档案 '+id,
    spend:campaign.spendFen,visitors:campaign.clickPeople,adds:campaign.added,views:campaign.paidPlays,
    details:{line:'付费播放 40,500 · 组件点击 49 次 / 41 人 · 成功添加 8 人 · 未获销售有效人数',
    script:clips.map(s=>stamp(s.start)+'　'+s.quote).join('\n'),sourceNote:'原声听写整理，非原始拍摄稿。每万付费播放添加 1.98 人。',points:[...clips.filter((_,i)=>[0,3,4,9].includes(i)).map(s=>({at:stamp(s.start),text:s.name})),...notes.slice(-10).map(n=>({at:stamp(n.at),text:n.text.slice(0,220)}))]}}}
}
export function asPacket(extra={}){
 return {schema:'xsj.video-dossier.v1',archiveUrl,simulation:true,snapshot:historic,recalculated:result,
  formulas:{costPerAddedYuan:'spendFen / 100 / added',clickedToAddedPercent:'added / clickPeople * 100',addsPer10kPaid:'added / paidPlays * 10000',pricePer1000Paid:'spendFen / 100 / paidPlays * 1000'},
  transcriptScope:'按原声分段听写整理，人工分段近似，非原始稿件。画面与原声为记录，解读与下次做法待复验。',
  clips:clips.map(({frame,...s})=>({...s,frameSeconds:Number(frame)})),creativeIndex,hypotheses:findings,rolePlaybook:craft,checklists,
  nextExperiments:exercises,proposedScript:draft,localReview:extra}
}
export function asMarkdown(extra={}){
 const x=exercises.find(o=>o.id===extra.option)||exercises[0]
 return ['# 演示数据 · '+id+' · '+title,
 '视频号 · 示例校区 · 林老师 · 2026-12-11 14:30:11 · 全片 111.874 秒',
 '[飞书单片复盘]('+archiveUrl+') · [历史数据原档]('+historic.feishu+') · [公开视频]('+historic.publicUrl+')',
 '## 24 小时投流表现',
 '消耗 320 元，付费播放 40,500，总播放 45,000。组件点击 49 次、41 人。总客资 11 人，成功添加 8 人，每人 40 元。点击后添加 19.5%，每万次付费播放添加 1.98 人（原档为 2.00）。',
 '定向 30～49 岁教培老板 · 京津冀等多城 · 放宽定向 · 出价 600 豆 · AI 线下课程。平台记录 CPM 7.90 元，空耗 17.50 元，点击成本 6.53 元，点击率 0.12%。关注 160，转发 135，点赞 19，评论 7。',
 '把预算用完不代表销售成交。添加成本来自平台净客资，后续按作品来源核实有效咨询和成交。\n没有能确认的纯自然播放、3 秒留存、完播、销售有效人数和成交。未留存原稿、制作人员和审批版本。数据来自演示夹具。',
 '## 写稿参考索引',...creativeIndex.map(c=>'- '+stamp(c.at)+'　'+c.label+' · '+c.tag+'　'+c.idea),
 '## 为什么停下，为什么咨询',...findings.map(f=>'### '+f.title+'\n'+f.body+' '+f.caveat),
 '## 逐段记录','口播为原声听写整理，时间码近似。原话中的数字为讲者举例或陈述，不应直接当作已验证事实。',
 ...clips.map(s=>'### '+stamp(s.start)+'　'+s.name+'\n\n> '+s.quote+'\n\n画面　'+s.visual+'\n\n复盘假设　'+s.reading+'\n\n写稿　'+s.write+'\n\n拍摄　'+s.shoot+'\n\n剪辑　'+s.edit),
 '## 按岗位复用',...Object.entries(craft).map(([k,v])=>'### '+k+'\n'+v.map(([t,s])=>'- '+t+'　'+s).join('\n')),
 '## 下一条 · '+x.title,x.hypothesis,x.keep,x.change,x.metric+'　'+x.base+'。'+x.guard,
 ...checklists[x.id].map((p,i)=>'- ['+(extra.checkedByPlan?.[x.id]?.[i]?'x':' ')+'] '+p),
 '## 由这条片衍生的新稿',...(extra.relatedDrafts?.length?extra.relatedDrafts.map(d=>'- '+d.title+'（'+d.id+'）'):['暂无关联稿件记录。']),
 '## 本机补充',extra.memo||'暂无结论补充',...(extra.notes||[]).map(n=>'- '+stamp(n.at)+'　'+n.text),
 '## 可继续编辑的新稿（未发布）',formattedScript()].join('\n\n')
}
