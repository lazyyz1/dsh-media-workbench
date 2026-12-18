import { archive } from './dossiers'
import {
  flowKey,
  realKey,
  safeGet,
  probeLabel,
  probes,
  simulated,
  judge,
  buildEvidence,
  ratio,
} from './logic'
import { activeCard, master, receiptsFor } from './拍剪联调/model'
import { readDB,commit,locked,key as deskKey,saved } from './拍剪联调/storage'
import {log} from './拍剪联调/model'
import {capable} from './拍剪联调/permissions'
import { cover } from './拍剪联调/media'
export const names = { natural: '自然流视频', paid: '投流视频' }
export const ns = 'xsj-idea-loop-13/'
const legacy = 'xsj-media-rev13/'
export const uidLoop = () => crypto.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2)
export const bookPath = (demo) => flowKey + (demo ? 'demo' : 'real') + '/book'
import { lessons } from './knowledge'
export const bookOf = lessons
export const makeURL = (who = 'ops', extra = {}) =>
  '#make?' + new URLSearchParams({ demo: who, page: 'board', ...extra }).toString()
export const reviewURL = (id, goal = 'paid', demo = false) =>
  '#review/' + id + '/' + (goal === 'natural' ? 'organic' : 'paid') + (demo ? '-demo' : '')
export function nextTopic(v, goal, demo = false, lesson = '', useDraft = false) {
  const who = sessionStorage.getItem(ns + 'writer') || 'ops'
  location.hash = makeURL(who, {
    topic: '1',
    goal,
    source: v?.id || '',
    lesson,
    example: demo ? '1' : '0',
    draft: useDraft ? '1' : '0',
  })
}
export function lessonGoal(r) {
  return (
    r.goal ||
    (['naturalFinish', 'organicShare', 'organicHold', 'organicFollow'].includes(r.metric)
      ? 'natural'
      : 'paid')
  )
}
export function goalFor(v) {
  if (v?.cardId) return v.purpose || 'natural'
  if (v?.purpose) return v.purpose
  return safeGet(ns + 'lens/' + v?.id, null) || 'paid'
}
export function storeLens(v, goal) {
  if (!v.cardId && !v.purpose)
    try {
      localStorage.setItem(ns + 'lens/' + v.id, JSON.stringify(goal))
    } catch {}
}
export function summaryOf(v, demo = false) {
  if (demo) return simulated(v, 'all', null, v, 0).m1
  return safeGet(realKey(v))
}
export const naturalMetrics = {
  naturalFinish: '自然完播率',
  organicHold: '自然 3 秒留存率',
  organicShare: '每千次自然播放转发',
  organicFollow: '每千次自然播放新增关注',
}
export function naturalSeries(v, demo, obs) {
  if (!demo)
    return obs.filter((o) => o.type === 'organic' && o.id === v.id).sort((a, b) => a.at.localeCompare(b.at))
  const example = v.id % 4
  const samples = [
    [0.04, 120, 67, 32, 2, 2],
    [1, 620, 66, 35, 13, 7],
    [3, 1800, 70, 36, 35, 22],
    [6, 3400, 72, 37, 61, 39],
    [12, 5100, 73, 39, 103, 72],
    [24, 6800, 74, 41, 158, 108],
    [48, 8200, 74, 40, 180, 119],
    [72, 8800, 73, 39, 202, 128],
  ]
  return samples.map(([h, n, x, y, s, f], idx) => {
    const plays = Math.round(n * (1 + example * 0.18))
    const hold3s = example === 0 ? x - 31 : x - example * 2,
      finishRate = example === 0 ? y - 20 : example === 1 ? y - 15 : y
    return {
      id: v.id,
      type: 'organic',
      at: new Date(Date.parse(v.published.replace(' ', 'T') + '+08:00') + (8 + h) * 36e5)
        .toISOString()
        .slice(0, 16),
      vals: {
        plays,
        hold3s,
        finishRate,
        avgWatchSec: Math.round(finishRate * 0.68),
        shares: example === 3 ? Math.ceil(s * 0.13) : s,
        likes: Math.round(plays * 0.04),
        comments: Math.round(plays * 0.006),
        saves: Math.round(s * 0.62),
        newFollows: f,
      },
    }
  })
}
export function readOrganic(list) {
  const x = list.at(-1)?.vals || {}
  const unit = (k) => (x.plays && x[k] != null ? +((x[k] * 1000) / x.plays).toFixed(2) : null)
  return {
    naturalFinish: x.finishRate ?? null,
    organicHold: x.hold3s ?? null,
    organicShare: unit('shares'),
    organicFollow: unit('newFollows'),
  }
}
export function naturalDiagnosis(list) {
  const x = list.at(-1)?.vals || {}
  const metrics = readOrganic(list)
  let key = 'wait',
    title = '先补作品后台的自然表现',
    reason = '从视频号或抖音作品后台截一张图，回来粘贴就能复盘。',
    action = '优先看播放量、3 秒留存和完播率。',
    metric = 'naturalFinish'
  if (x.plays != null) {
    if (x.plays < 100) {
      title = '先等更多播放，再判断内容'
      action = '先等更多人看过，再决定要不要改。'
      reason = '目前仅记录到 ' + x.plays + ' 次自然播放。看过的人还不多，暂时看不出开头或选题好不好。'
    } else if (x.hold3s != null && x.hold3s < 50) {
      key = 'intro'
      title = '先看看开头能不能留住人'
      reason = '3 秒留存率为 ' + x.hold3s + '%。先核对第一句话与封面承诺是否一致。'
      action = '保留正文和结尾，只改前 3 秒。先给结果，再讲方法。'
      metric = 'organicHold'
    } else if (x.finishRate != null && x.finishRate < 30) {
      key = 'middle'
      title = '先检查中段是否拖长了铺垫'
      reason = '完播率为 ' + x.finishRate + '%。仅凭完播率不能锁定具体流失秒数。'
      action = '只把案例提到第一段，保持开场和核心信息不变。'
    } else if (metrics.organicShare != null && metrics.organicShare < 3) {
      key = 'share'
      title = '值得测试观众愿不愿意转发'
      reason = '每千次播放有 ' + metrics.organicShare + ' 次转发，先检查结尾有没有别人用得上的信息。'
      action = '保留前半段，只把结尾改成可以转给同事的一条操作清单。'
      metric = 'organicShare'
    } else if (x.finishRate != null && x.hold3s != null) {
      key = 'keep'
      title = '保留开场结构，换一个具体案例'
      reason =
        '3 秒留存 ' + x.hold3s + '%，完播 ' + x.finishRate + '%。下一条沿用这个开头，看看效果是否稳定。'
      action = '保留第一句、时长和节奏，只替换中间的案例。'
    } else {
      title = '有播放记录，还缺内容留存'
      reason = '只知道播放量不能判断观众看到了哪里。'
    }
  }
  return { key, title, reason, action, metric, metrics }
}
export function getCard(id) {
  try {
    return readDB().cards.find((x) => x.id === id)
  } catch {
    return null
  }
}
export function linkedCard(v) {
  const c = v?.cardId && getCard(v.cardId)
  return c && activeCard(c) ? c : null
}
export function makeReleaseId(c, r) {
  const key = JSON.stringify([c.id, r.id || r.key, master(c)?.id, r.account])
  let a = 2166136261,
    b = 23
  for (const ch of key) {
    a = Math.imul(a ^ ch.charCodeAt(0), 16777619)
    b = (b * 37 + ch.charCodeAt(0)) & 0x3ffff
  }
  return 1000000 + (a >>> 0) * 262144 + b
}
function timeOf(t) {
  const dt = new Date(t)
  if (!isFinite(+dt)) return ''
  return new Date(+dt + 28800000).toISOString().slice(0, 19).replace('T', ' ')
}
export function published() {
  let db
  try {
    db = readDB()
  } catch {
    return []
  }
  return db.cards
    .filter((c) => activeCard(c) && c.loop && master(c))
    .flatMap((c) =>
      receiptsFor(c).map((r) => ({
        id: makeReleaseId(c, r),
        cardId: c.id,
        receiptId: r.id,
        channel: r.platform,
        owner: r.name,
        title: r.actualTitle || c.title,
        purpose: ['natural','paid'].includes(r.intent) ? r.intent : null,
        pending: !['natural','paid'].includes(r.intent), url:r.url,
        archivedTitle:c.title,
        modeDemo: c.loop.example,
        published: timeOf(r.at),
        src: cover(c.thumb) || (/^data:image\/(jpeg|png|webp);base64,/.test(c.thumb || '') ? c.thumb : ''),
        media: master(c).source,
        caption: c.caption,
        details: [],
        approved: 0,
        flight: null,
        daily: null,
        totals: {
          views: null,
          spend: null,
          clicks: null,
          visitors: null,
          adds: null,
          cost: null,
          shares: null,
          likes: null,
          saves: null,
          follows: null,
          comments: null,
        },
        planUnknown: true,
      })),
    )
}
export async function decideRelease(v, goal) {
  if (!v?.cardId || v.modeDemo || !['paid','natural'].includes(goal)) throw Error('请选择已发布的作品')
  const base=readDB(), me=base.members.find(m=>m.id===saved(deskKey+'-who'))
  if (!me || !capable(me,'投放操作')) throw Error('请由运营或投手决定')
  if(v.purpose===goal)return
  await locked(()=>commit(base,me,db=>{
    const c=db.cards.find(c=>c.id===v.cardId)
    const r=c && activeCard(c) && receiptsFor(c).find(r=>r.id===v.receiptId)
    if(!r || r.availability!=='online'||r.url!==v.url||makeReleaseId(c,r)!==v.id|| (r.intent||'pending')!==(v.purpose||'pending')) throw Error('发布记录已更新，请刷新核对')
    r.intent=goal
    ;(r.decisions??=[]).push({goal,by:me.id,at:new Date().toISOString()})
    log(c,me,r.platform+' · '+r.name+' 选择'+(goal==='paid'?'投流跟进':'自然流复盘'))
  },()=>saved(deskKey+'-who')===me.id))
  v.purpose=goal
  v.pending=false
}
export function newMaterials() {
  return [...DATA.lib.filter((x) => !x.cardId), ...published()]
}
export function obsFor(v) {
  return safeGet(legacy + 'snapshots', []).filter((r) => r.id === v.id)
}
export function getEvidence(v, demo, goal) {
  const obs = obsFor(v),
    org = naturalSeries(v, demo, obs)
  const ev = demo ? simulated(v, 'all', null, v, 0) : buildEvidence(v, obs, 'all', summaryOf(v))
  const ins = goal === 'natural' ? naturalDiagnosis(org) : judge(v, ev, [])
  return { ev, ins, org }
}
export const tagLine = (v, demo) => {
  const m = demo ? summaryOf(v, true) : buildEvidence(v, obsFor(v), 'all', summaryOf(v)).m1
  return formatM1(m)
}
export function formatM1(m) {
  if (!m) return ''
  const kind = m.direct ? '来自这次投放' : '来自这条视频'
  return kind + ' ' + m.total + ' 位新增，' + m.valid + ' 位有效。' + (m.feedback || m.tag || '')
}
export function sampleFor(metric, ev, org) {
  if (naturalMetrics[metric]) return org.at(-1)?.vals?.plays
  if (metric === 'quality' || metric === 'cost') return ev.m1?.direct ? ev.m1.valid + ev.m1.invalid : 0
  if (metric === 'addRate') return ev.ad.visitors
  return ev.content?.plays
}
export function sufficient(metric, n) {
  return n >= (metric === 'addRate' ? 15 : ['quality', 'cost'].includes(metric) ? 5 : 100)
}
export function refsFor(demo, goal) {
  const all = newMaterials(),
    lessons = bookOf(demo),
    items = []
  for (const r of lessons) {
    if (lessonGoal(r) !== goal) continue
    const verified = lessons.find(
      (x) =>
        x.goal === goal &&
        x.metric === r.metric &&
        x.trace?.includes(r.key) &&
        ['初步支持', '需要修正'].includes(x.verdict),
    )
    items.push({
      key: r.key,
      round: r.round || 1,
      source: r.source,
      kind: lessonGoal(r),
      title: r.title,
      owner: r.owner,
      fact: r.fact,
      action: r.action,
      verdict: verified?.verdict || r.verdict,
      metric: r.metric,
      baseline: r.baseline,
      enough: r.enough && (!naturalMetrics[r.metric] || r.sampleSize >= 100),
      comment: verified?.comment || r.comment || '',
      sales: goal === 'paid' && r.proof?.m1 ? formatM1(r.proof.m1) : '',
      revision: r.revision,
      written: true,
      example: demo,
      created: r.created,
    })
  }
  for (const v of all) {
    if (v.modeDemo && !demo) continue
    if (!demo && goalFor(v) !== goal) continue
    const { ev, ins, org } = getEvidence(v, demo, goal)
    if (!demo && goal === 'natural' && !org.length) continue
    if (!demo && goal === 'paid' && !v.daily && !ev.capture && !ev.contentRow) continue
    items.push({
      key: 'source-' + goal + '-' + v.id,
      kind: goal,
      source: v.id,
      title: v.title,
      owner: v.owner,
      fact: ins.reason,
      verdict: '待验证',
      metric: ins.metric,
      baseline: ins.metrics[ins.metric],
      enough: sufficient(ins.metric, sampleFor(ins.metric, ev, org)),
      action: ins.action,
      sales: goal === 'paid' ? tagLine(v, demo) : '',
      example: demo,
    })
  }
  if (!demo && goal === 'paid')
    for (const r of archive)
      items.push({
        key: r.key,
        source: r.source,
        kind: 'paid',
        title: r.title,
        owner: r.owner,
        action: r.action,
        fact: r.fact,
        verdict: '待验证',
        metric: r.metric,
        baseline: r.baseline,
        enough: r.enough,
        written: true,
        archived: true,
      })
  return items
}
export function rankRefs(refs, question, goal) {
  const qs = question.toLowerCase().replace(/\s+/g, '')
  const score = (r) => {
    const txt = [r.title, r.owner, r.fact, r.action, r.sales, r.comment].join(' ').toLowerCase()
    const tags = [
      '校长',
      '团队',
      '招生',
      '管理',
      '教培',
      '机构',
      '人工智能',
      '会议',
      '周会',
      'AI',
      '复盘',
      '反馈',
      '作业',
      '家长',
      '学生',
      '孩子',
      '学习',
      '老师',
      '课堂',
      '服务',
      '运营',
      '试听',
      '咨询',
    ]
    const matched = tags.filter((t) => qs.includes(t.toLowerCase()) && txt.includes(t.toLowerCase())).length
    return (
      (r.kind === goal ? 30 : 0) +
      (r.key.startsWith('verify-') ? 16 : 0) +
      (r.written ? 14 : 0) +
      (r.sales && goal === 'paid' ? 6 : 0) +
      (r.verdict === '初步支持' ? 9 : 0) +
      (r.verdict === '需要修正' ? 3 : 0) +
      matched * 13
    )
  }
  return [...refs].sort((a, b) => score(b) - score(a))
}
export function redact(s) {
  return String(s || '')
    .replace(/https?:\/\/\S+|1[3-9]\d{9}|[\w.-]+@[\w.-]+\.[a-z]+/gi, '[已隐去]')
    .slice(0, 380)
}
export function compose({ question, refs, goal, style, turn }) {
  const first = refs[0],
    seed = (question || first?.title || '').replace(/^#+\s*/, '').trim()
  const kid = /家长|作业|亲子|学生|孩子/.test(seed)
  const people = kid ? '家长' : '校长'
  const sales = refs
    .map((r) => r.sales)
    .filter(Boolean)
    .join(' ')
  const narrow = goal === 'paid' && /个人学习|人群不符|不符合目标|资料党|非目标/.test(sales)
  const buyerQuestions = goal === 'paid' && /流程|上手|不会用|执行|落地|老师怎么用|学不会/.test(sales)
  const searchNeed = goal === 'paid' && /招生|试听|到访|续费|家长沟通/.test(sales)
  const fixes = refs.filter((r) => r.verdict === '需要修正').map((r) => r.comment || r.action)
  const confirmed = refs.filter((r) => r.verdict === '初步支持').map((r) => r.comment || r.action)
  const lesson = refs.find((r) => r.verdict !== '需要修正') || null
  const intro =
    lesson &&
    (['organicHold', 'hold3s'].includes(lesson.metric) ||
      /只改前 3 秒|只换前三秒|开头留存/.test(lesson.action))
  const clear = lesson && lesson.metric === 'addRate'
  const what = seed
    .split(/[\n。！]/)[0]
    .replace(/^(我想做|想做|拍一条|我想讲|做一条|讲讲)/, '')
    .replace(/[？?，,]$/, '')
    .slice(0, 36)
  const who = narrow ? '正在带团队的机构负责人' : people
  const topic = kid ? '作业' : searchNeed || /试听|招生|家长|客户|咨询|线索/.test(seed) ? '招生' : '执行'
  const scenario = {
    作业: [
      '孩子做完题，能说出自己是从哪一步想通的吗？',
      '找一道昨天的错题，挡住答案，让孩子先讲第一步。再让 AI 只追问一句“你为什么先做这一步？”最后换一道同类题，看看他能不能自己走下去。',
      '先让孩子说，再让工具问，最后换题再试一次。',
      '把一道错题放到镜头前，遮住答案，示范一次提问。',
    ],
    招生: [
      '试听结束的第二天，老师接到的是一句“记得回访”，还是一个明确的任务？',
      '假设一个孩子第一次独立讲出了思路。把这次表现、家长关心的问题、下一次回访时间写在同一张记录里。再请负责老师照着它打一次电话，你会马上发现哪里还缺信息。',
      '一次具体表现、一个未解问题、一个下次联系时间。',
      '用虚构的试听记录做演示，依次圈出表现、疑问和时间。',
    ],
    执行: [
      '周会上说了三遍的事，为什么散会以后还是没人动？',
      '拿一条“本周优化教学服务”的安排，换成“周五前，教研负责人拿出两段课堂记录，和老师一起找出一个能改的动作”。让 AI 先帮你列出负责人、时间和交付物，再请当事人核对。',
      '谁来做，什么时候做完，拿什么看结果。',
      '展示同一条任务改写前后的样子，只放虚构内容。',
    ],
  }[topic]
  const relevant = lesson || refs.find((r) => r.verdict === '初步支持')
  const excerpt = relevant?.action.match(/[“「]([^”」]{4,48})[”」]/)?.[1]
  const hook = excerpt || (turn % 2 ? '先给你看一个能直接试的办法。' + scenario[2] : scenario[0])
  const tone = style === 'case' ? '举个例子。' : style === 'check' ? '先检查这三件事。' + scenario[2] : ''
  const ending =
    goal === 'natural'
      ? lesson?.metric === 'organicFollow'
        ? '下一条，演示怎么检查这一步有没有做到位。'
        : lesson?.metric === 'organicShare'
          ? '把这三步转给身边需要的人。' + scenario[2]
          : '试完以后，留一句你最想改的地方。' + scenario[2]
      : (narrow ? '如果你正在负责一家校区的团队管理，' : '如果你也遇到了这个问题，') +
        (clear
          ? '点视频下方的咨询入口，把你现在卡住的一步告诉我们。'
          : '可以通过下方入口带着自己的具体问题来咨询。')
  const opener =
    (narrow ? '这条讲给正在带团队的校长听。' : '') +
    (intro && !excerpt && turn % 2 === 0 ? scenario[2] : hook)
  const bridgeText = buyerQuestions && !kid ? '真正需要回答的是，老师听完以后第一步做什么？' : ''
  const body = [opener, '聊到“' + what + '”，' + bridgeText + tone + scenario[1], ending].join('\n\n')
  const title = (turn % 2 ? '从一个案例讲清' + what : what + '，先从一个场景说起').slice(0, 52)
  const metric =
    goal === 'natural' ? lesson?.metric || 'organicHold' : narrow ? 'quality' : lesson?.metric || 'quality'
  const action = {
    organicHold: '只换前三秒的开头，观察同一发布时长下的 3 秒留存。',
    naturalFinish: '把主要案例提前，观察同一发布时长下的自然完播率。',
    organicShare: '把结尾改成可直接转发的步骤，观察每千次自然播放的转发数。',
    organicFollow: '结尾预告下一条具体要解决的问题，观察每千次自然播放新增关注。',
    hold3s: '先给结果再讲背景，核对作品的 3 秒留存率。',
    finishRate: '将案例提前，核对作品的完播率。',
    addRate: '只调整结尾引导，检查点击后添加比例。',
    quality: narrow
      ? '只在开头明确服务对象，保持投放条件不变，观察销售有效占比。'
      : '面向同一类客户，看看换个案例能不能带来更多有效咨询。',
    cost: '保持同一投放条件，观察每位有效客资的获取成本。',
  }[metric]
  const refsText = [
    narrow
      ? '销售反馈里有非目标人群，开头明确服务对象。'
      : sales
        ? '已参考销售给出的需求类型，口播避免使用客户原话。'
        : '',
    intro ? '根据开头留存建议，把结果放到前三秒。' : '',
    clear ? '根据承接建议，在结尾说明点击后能做什么。' : '',
    confirmed.length ? '上次有效的做法是' + confirmed[0] : '',
    fixes.length ? '上次没改善，建议换个做法。' + fixes[0] : '',
    lesson && !intro && !clear ? '参考做法是' + lesson.action : '',
  ]
    .filter(Boolean)
    .map(redact)

  const reference = first?.archived ? archive.find((x) => x.key === first.key) : null
  const shot = [
    scenario[3],
    relevant?.verdict === '初步支持' ? '沿用上次效果好的开场节奏。' : '',
    fixes.length ? '避开上次没有起效的改法，先用一个具体结果开场。' : '',
  ]
    .filter(Boolean)
    .join(' ')
  if (reference) {
    const scenes = {
      'DZ-261211-01': [
        '附近几家编程班都开始用 AI 了，家长为什么还要选你？',
        '同样一节课，先让孩子跟着做一个小游戏，再让他自己说清为什么会出错。请老师演示怎么让 AI 只提问、不直接给答案。家长能看到的变化，是孩子开始自己找原因了。',
        '想把这个过程放进试听课的校长，可以来看看课堂提问清单。',
      ],
      'DZ-261211-02': [
        '一个校区只有三位老师，怎么把十几位家长的问题都跟进到？',
        '拿一次试听来举例。先把家长当场问的问题记下来，再按问题分给老师，最后约好下一次联系时间。把这三步做成一张表，哪一步漏了，一眼能看到。',
        '正在带团队的校长，可以从下方入口了解这张跟进表怎么用。',
      ],
      'DZ-261211-03': [
        '开了几家分校的校长，你知道昨天哪家校区漏掉了回访吗？',
        '打开一份去掉姓名的试听记录。先看谁来过，再看谁联系过，最后查谁没有约下次时间。挑出一条漏掉的记录，现场示范如何把下一步交给老师。',
        '想自己检查的校长，可以先看一页回访自查表。',
      ],
    }[reference.key]
    if (seed === reference.title && scenes)
      return {
        title: [
          '编程试听课，家长能看到什么变化？',
          '三位老师怎么分工，才能少漏回访？',
          '连锁校长怎么查出漏掉的回访？',
        ][reference.source - 26121101],
        body: scenes.join('\\n\\n'),
        action: '在相似投放条件下看点击后添加比例有没有提高。',
        metric: 'addRate',
        why: [reference.action],
        shot: reference.shoot + reference.cut,
        cover: scenes[0].slice(0, 16),
      }
    refsText.unshift(reference.action)
  }
  return {
    title,
    body,
    action,
    metric,
    why: refsText,
    shot: reference ? reference.shoot + reference.cut : shot,
    cover: what.slice(0, 16),
  }
}
