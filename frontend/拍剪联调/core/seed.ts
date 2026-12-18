import {
  baseDemo, createCard, date,
  capabilities,
  latest,
  type VideoBreakdown,
  type Card,
  type DB,
  type Segment,
  type OrganicSnapshot,
  windows,
} from './model'
import { ensureTasks, grantMaster, issueCode } from './publishing'
import { cutoff48h } from './metrics'
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000).toISOString()
export function emptyBreakdown(c: Card, clipId: string): VideoBreakdown {
  return {
    cardId: c.id,
    clipId,
    fourLines: ['', '', '', ''],
    segments: [],
    visualCraft: '',
    editCraft: '',
    missingNotes: '',
    copyCraft: {
      originalRevision: c.scriptVersions.find((x) => x.revision === 1)?.revision,
      shootingRevision: c.shootingRevision,
      transcript: '',
      subtitles: '',
      receiptIds: c.receipts.filter((r) => r.clipId === clipId).map((r) => r.id!),
      hook: '',
      argument: '',
      audience: '',
      cta: '',
    },
  }
}
export function demo(): DB {
  const d = baseDemo(),
    m = d.media
  d.defaults.policy = 'FOLLOW_EDITOR'
  d.defaults.policyVersion = 1
  d.members[0].capabilities = [...capabilities]
  d.members[1].capabilities = [...capabilities]
  d.members.push({
    id: 'ye',
    name: '叶青',
    rights: ['发布'],
    capabilities: ['运营复盘', '投放操作', '资金查看'],
  })
  for (const a of d.accounts)
    Object.assign(a, { businessLine: 'B', opsId: 'ye', rule: a.id === 'dy' ? 'ops' : 'editor' })
  d.accounts.push({
    id: 'tg',
    name: '示例课堂实验室',
    businessLine: 'C',
    channel: '视频号',
    ip: '示例课堂',
    handle: '家长课堂',
    active: true,
    opsId: 'ye',
    rule: 'ops',
  })
  d.cards.forEach((c, i) => {
    c.businessLine = 'B'
    c.serialNo = 'B-DZ-' + hoursAgo(0).slice(0, 7).replace('-', '') + '-' + String(i + 1).padStart(3, '0')
    if (c.raw) c.shootingRevision = 1
    if(i===3){c.editSlot=date(1)+'T14:30';c.due=date(2)+'T17:30'}
    if(i===4){c.editSlot=date()+'T10:00';c.due=date(1)+'T16:00'}
    if(i===5){c.due=date()+'T18:00'}
    c.scriptVersions.push({
      title: c.title,
      body: c.body,
      ip: c.ip,
      caption: c.caption,
      shots: c.shots,
      revision: 1,
      origin: '导入',
      by: 'ops',
      at: hoursAgo(48),
    })
    if (c.receipts.length)
      Object.assign(c.receipts[0], {
        id: 'r8',
        clipId: latest(c)!.id,
        availability: 'online',
        confirmedAt: hoursAgo(0),
        contentSource: 'card_fallback',
      })
    grantMaster(c, { allowRemix: true })
    ensureTasks(d, c)
  })
  const incoming=createCard(d,d.members[1],{
    title:'校长怎么判断一节试听课有没有效果？',ip:'林老师',
    body:'试听结束，先别问孩子喜不喜欢。让他现场把刚才学会的方法讲一次。',caption:'试听结束，问孩子一个问题',
    shots:[{duration:'前 5 秒',visual:'老师手拿课堂记录表，拍一段表格特写。',speech:'试听结束，先别问孩子喜不喜欢。'}]})
  incoming.id='incoming-sample'
  incoming.approved=true
  incoming.businessLine='B'
  incoming.raw='https://drive.example.invalid/raw/lesson'
  incoming.rawProvidedBy=incoming.worker
  incoming.rawProvidedAt=hoursAgo(1)
  incoming.footageMemo='主机位用第 2 遍，课堂记录表特写在「补充镜头」文件夹。'
  incoming.shootingRevision=1
  incoming.editSlot=date(1)+'T09:30'
  incoming.due=date(1)+'T17:30'
  incoming.history.unshift({who:'林夏',what:'交原片给沈舟 · 附剪辑说明',when:incoming.rawProvidedAt})
  incoming.scriptVersions.push({title:incoming.title,body:incoming.body,ip:incoming.ip,caption:incoming.caption,shots:incoming.shots,revision:1,origin:'导入',by:'ops',at:hoursAgo(24)})
  d.cards.push(incoming)
  const shoot=createCard(d,d.members[0],{
    title:'试听课上，先看孩子有没有主动提问',ip:'林老师',
    body:'孩子主动提了什么问题？把这个问题讲给家长听，比一句课堂表现很好更有用。',
    caption:'试听课结束，告诉家长一件具体的小事。',shots:[{duration:'开头',visual:'出镜人拿起一张匿名课堂记录。',speech:'孩子主动提了什么问题？'}]})
  shoot.id='scheduled-shoot'
  shoot.approved=true
  shoot.businessLine='B'
  shoot.slot=date()+'T09:30'
  shoot.place='一楼演播室'
  shoot.editSlot=date(1)+'T11:00'
  shoot.due=date(2)+'T11:30'
  shoot.history.unshift({who:'林老师',what:'确认派拍 · 林夏拍摄，沈舟剪辑',when:shoot.slot.replace('T',' ')})
  d.cards.push(shoot)
  m.adAccounts.push(
    { id: 'school', name: '山石教培', businessLine: 'B', ownerId: 'ye' },
    { id: 'home', name: '示例课堂', businessLine: 'C', ownerId: 'ye' },
  )
  for (const [i, title] of [
    '试听以后，家长为什么没回来？',
    '试听没有下文？先看这张反馈单',
    '孩子做实验，家长该不该帮忙？',
  ].entries()) {
    const child = i === 1,
      home = i === 2,
      id = 'case-' + i,
      ip = home ? '示例课堂' : '山石',
      businessLine = home ? 'C' : 'B'
    const accountId = home ? 'home' : 'school',
      account = home ? 'tg' : 'wx',
      planId = 'plan-' + i,
      receiptId = 'post-' + i
    const hook = home
      ? '他接错了，你会马上动手吗？'
      : child
        ? '这张空白反馈单，是家长没回来的原因吗？'
        : '试听完的家长，第二天为什么不回消息？'
    const evidence = home
      ? '让孩子先画一次自己的电路，讲出哪一步灯不亮。'
      : '给家长看孩子第一次举手时，老师记录的那句话。'
    const cta = home ? '收藏今晚的亲子观察表。' : '校长们，拿走这张试听观察表，明天试一次。'
    const body = [hook, evidence, cta].join('\n')
    const c = structuredClone(d.cards[7])
    Object.assign(c, {
      id,
      serialNo:
        businessLine +
        '-' +
        (home ? 'TG' : 'SS') +
        '-' +
        hoursAgo(300).slice(0, 7).replace('-', '') +
        '-00' +
        (i + 1),
      ip,
      businessLine,
      title,
      body,
      caption: title,
      thumb: 'media/' + [10, 11, 12][i] + '.jpg',
      targets: [account],
      parentId: child ? 'case-0' : undefined,
      parentClipId: child ? 'case-0-v2' : undefined,
      revision: 2,
      shootingRevision: 2,
      slot: hoursAgo(282).slice(0, 16),
      place: home ? '科学教室' : '试听教室',
      raw: 'https://drive.example.invalid/raw/' + id,
      adReady: true,
      complianceChecked: true,
      history: [{ who: '林老师', what: '精剪 V2 通过，核准公开与二创', when: hoursAgo(266) }],
      publishTasks: [],
      grants: [],
    })
    c.scriptVersions = [1, 2].map((revision) => ({
      title,
      body: revision === 1 ? body.replace(hook, home ? '今天做电路实验。' : '今天聊聊试听。') : body,
      ip,
      shots: [],
      caption: title,
      revision,
      by: 'ops',
      origin: revision === 1 ? '导入' : '修订',
      at: hoursAgo(300 - revision * 5),
    }))
    c.clips.forEach((v, j) => {
      Object.assign(v, {
        id: id + '-v' + v.rev,
        scriptRevision: 2,
        when: hoursAgo(272 - j * 3),
        reviewedAt: hoursAgo(270 - j * 4),
        link: 'https://drive.example.invalid/demo/' + id + '/' + j,
        source:
          typeof document !== 'undefined' && document.documentElement.hasAttribute('data-no-samples')
            ? ''
            : 'media/' + (j + 1) + '.mp4',
      })
      if (!j)
        v.notes = [
          {
            id: 'note-' + i,
            who: '林老师',
            authorId: 'boss',
            cardId: id,
            clipId: v.id,
            time: hoursAgo(270),
            text: '提问停半秒，给观众读完标题的时间。',
            at: 2.35,
            rev: 1,
            scope: 'time',
            done: true,
          },
          {
            id: 'all-' + i,
            who: '林老师',
            text: '整片保持同一套字幕。',
            time: hoursAgo(270),
            at: 0,
            rev: 1,
            scope: 'all',
            done: true,
          },
        ]
    })
    const v = latest(c)!
    Object.assign(c.receipts[0], {
      id: receiptId,
      taskId: undefined,
      clipId: v.id,
      account,
      name: d.accounts.find((a) => a.id === account)!.name,
      key: '视频号:XSJdemo' + i,
      url: 'https://weixin.qq.com/sph/XSJdemo' + i,
      title,
      at: hoursAgo(260),
      confirmedAt: hoursAgo(259),
      contentSource: 'manual',
      actualTitle: title,
      actualBody: evidence + ' ' + cta,
      corrections: [],
    })
    grantMaster(c, { adAllowed: true, shareAllowed: true, allowRemix: true })
    ensureTasks(d, c)
    for (const t of c.publishTasks) {
      t.createdAt = v.reviewedAt!
      t.updatedAt = c.receipts[0].confirmedAt!
    }
    d.cards.push(c)
    const b = emptyBreakdown(c, v.id)
    b.fourLines = [
      home ? '让孩子自己找到断点' : '把试听结果从评价换成观察记录',
      home ? '爱做实验的小学生家长' : '负责试听转化的校长',
      '可马上照做的一张表',
      '先给具体情境，再展示证据',
    ]
    b.visualCraft =
      '首帧人物直视镜头，问题放在上方。侧窗柔光，正面中近景。提到记录时切俯拍特写，表格占画面中间三分之二。竖屏底部留白，示例表已去姓名。'
    Object.assign(b.copyCraft, {
      transcript: body.replace('一次', '一遍'),
      subtitles: [hook, home ? '先画 · 再查' : '先看行为 · 再谈反馈', cta].join('\n'),
      hook,
      argument: evidence,
      audience: b.fourLines[1],
      cta,
    })
    b.editCraft =
      '前 3 秒定机位，2.35 秒停顿。第 8 秒推近表格，关键词加粗。第 16 秒短促提示音，降低配乐，保留人声。第 26 秒回到人物，出现领取提示。'
    b.missingNotes = '合成教学案例，播放器沿用本地示例视频。文字与时间码用于演示交互，未对示例视频逐字转录。'
    b.segments = (['高光', '筛人', '踩坑', '转化'] as const).map(
      (mark, j): Segment => ({
        id: id + '-seg' + j,
        cardId: id,
        clipId: v.id,
        startMs: [0, 3250, 8700, 26000][j],
        endMs: [3250, 8700, 26000, 32000][j],
        subject: [hook, b.fourLines[1], evidence, cta][j],
        role: ['制造悬念', '明确对象', '展示反例', '给行动'][j],
        progression: ['从困惑切入', '缩小范围', '从评价转为观察', '回扣最初问题'][j],
        shot: ['正面中近景', '侧面中景', '俯拍特写', '正面近景'][j],
        speech: [hook, b.fourLines[1], evidence, cta][j],
        technique: ['停顿', '关键词上屏', '局部放大', '音乐淡出'][j],
        mark,
        factKind: (['fact', 'judgment', 'hypothesis', 'fact'] as const)[j],
      }),
    )
    b.lineEvidence = b.segments.map((s) => s.id)
    m.breakdowns.push(b)
    if (!home)
      m.retros.push({
        cardId: id,
        clipId: v.id,
        verdict: child ? '观察' : '推荐',
        oneLineSummary: child ? '只替换开场问句，继续看有效咨询。' : '从试听后的沉默切入，校长能代入。',
        evidenceBasis: '24h 留存与评论中的反馈表提问',
        nextVerify: '固定表格镜头，测试开场提问',
        causes: ['提问具体，证据出现较早'],
        improvements: ['表格再多停留一秒'],
        reusablePractices: [
          { practice: '先提问再出表', scenario: '校长日常管理', boundary: '不直接套用到低龄家长' },
        ],
        sampleTag: child ? null : 'hit',
        depth: child ? 'quick' : 'deep',
        updatedAt: hoursAgo(2),
        updatedBy: 'ops',
      })
    windows.forEach((window, j) => {
      const row: OrganicSnapshot = {
        receiptId,
        window,
        plays: [18630, 21500, 780][i] * (j + 1),
        avgWatchSec: 17 + i,
        hold2s: 81,
        hold3s: 75 - i * 8,
        hold5s: 59,
        finishRate: 38 - i * 7,
        likes: 116 + j * 13,
        comments: 33 + j * 5,
        saves: 70 + j * 11,
        shares: 24 + j,
        profileVisits: 48 + j,
        newFollows: 15 + j,
        organicAdds: 6 + j,
        commentHighlights: [home ? '观察表适合几年级？' : '能看一下老师填完的反馈表吗？'],
        observedAt: hoursAgo([236, 188, 92, 1][j]),
        source: '合成示例',
      }
      m.organic.push(row)
    })
    m.plans.push({
      id: planId,
      name: ip + ' · ' + ['课堂观察', '问句复验', '亲子实验'][i],
      accountId,
      isMultiCreative: false,
      status: child ? 'paused' : 'active',
    })
    m.creatives.push({ planId, cardId: id, clipId: v.id, receiptId })
    for (const n of [0, 1, 2])
      m.snapshots.push({
        planId,
        accountId,
        counterScope: 'lifetime',
        baseline: n === 0,
        batchId: 'test-' + n,
        observedAt: hoursAgo([245, 110, 1][n]),
        source: '合成示例',
        spendFen: n * (30000 + i * 3700),
        impressions: n * (34000 + i * 450),
        views: n * (14500 + i * 330),
        clicks: n * (470 + i * 23),
        adds: n * (12 - i),
      })
    if (!child) m.beans.push({ id: 'credit-' + i, accountId, type: '充值', qty: 1000, at: hoursAgo(160) })
    m.beans.push({ id: 'bean-' + i, accountId, planId, type: '消耗', qty: 230 + i * 20, at: hoursAgo(80) })
    const code = 'XSJ0' + (i + 1)
    issueCode(d, {
      code,
      planId,
      receiptId,
      version: 1,
      status: 'bound',
      materialVersionId: 'offer-' + i,
      offerSnapshot: {
        version: 'V1',
        fileRef: '素材库 / ' + code + '.pdf',
        title: home ? '亲子观察表' : '试听记录模板',
        promise: '空白表一份，附填写示例',
      },
    })
    for (let j = 0; j < (home ? 2 : 8); j++) {
      const enteredAt = hoursAgo(j === 6 ? 12 : 130 - j)
      m.leads.push({
        id: code + j,
        customerId: 'demo-' + code + j,
        businessLine,
        code,
        relationType: '新增',
        attributionLevel: 1,
        isSimulation: j === 7,
        enteredAt,
        cutoff48hAt: cutoff48h(enteredAt),
        qualification48h: j < 3 ? 'T' : j < 5 ? 'F' : 'U',
        locked48hAt: j < 5 ? cutoff48h(enteredAt) : undefined,
        nonTargetReason: j === 3 ? '非决策人' : j === 4 ? '行业不符' : undefined,
        painQuote: j === 0 ? (home ? '不知道什么时候该帮忙' : '老师写的反馈太笼统了') : undefined,
      })
    }
    m.payments.push({
      leadId: code + '0',
      type: '收款',
      amountFen: 219900,
      voucherNo: 'DEMO-' + i,
      monthState: '已确认',
      at: hoursAgo(30),
    })
  }
  m.plans.push({
    id: 'mix',
    name: '两版开场联合测试',
    accountId: 'school',
    isMultiCreative: true,
    status: 'active',
  })
  m.creatives.push(...m.creatives.slice(0, 2).map((r) => ({ ...r, planId: 'mix' })))
  m.snapshots.push(...m.snapshots.slice(0, 3).map((s) => ({ ...s, planId: 'mix', spendFen: s.spendFen * 2 })))
  issueCode(d, {
    code: 'MIX01',
    receiptId: 'post-0',
    planId: 'mix',
    version: 1,
    status: 'bound',
    materialVersionId: 'mix-offer',
    offerSnapshot: {
      title: '试听联合观察表',
      promise: '提供试听记录示例',
      version: 'V1',
      fileRef: '素材库 / mix.pdf',
    },
  })
  issueCode(d, {
    code: 'PRE01',
    taskId: d.cards[6].publishTasks[0].id,
    version: 1,
    status: 'reserved',
    materialVersionId: 'flow-1',
    offerSnapshot: {
      version: 'V1',
      fileRef: '素材库 / flow.pdf',
      title: '工作流表',
      promise: '领取团队协作模板',
    },
  })
  return d
}
