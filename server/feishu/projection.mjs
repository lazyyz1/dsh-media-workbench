import { FULL, SAFE, businessDay, validId } from './kb-targets.mjs'
import { calculateMetrics } from '../../shared/metrics/calculator.mjs'
import { buildExternalWritingBrief, validateAiAnalysisOutput } from '../../shared/contracts/dossier-v2.mjs'
import { validateCampaignReviewOutput } from '../../shared/contracts/review-evidence-v1.mjs'

export const display = (n, suffix = '') => n == null ? '待核' : String(n) + suffix
export const money = n => n == null ? '待核' : '¥' + Math.floor(n / 100) + '.' + String(n % 100).padStart(2,'0')
export const acts = ['开场','需求','方案','验证','引导']
export function policyOf({ projectionPolicy,visibilityTier } = {}) {
  const legacy = visibilityTier === 'full' ? FULL : visibilityTier === 'sanitized' ? SAFE : undefined
  const policy = projectionPolicy ?? legacy ?? FULL
  if (![FULL,SAFE].includes(policy) || visibilityTier !== undefined && legacy !== policy)
    throw new Error('Invalid projection scope')
  return policy
}

const sensitive = /@|(?:https?|ftp|file|javascript|data):|www|[a-z0-9-]+\.[a-z]{2,}(?:\b|\/)|\/\/|提取码|取件码|访问码|密码|口令|秘钥|密钥|令牌|pass(?:code|word)|pwd|accesscode|token|secret|apikey|bearer|微信号|微信[:=][a-z0-9]|(?:wx|vx)[:=][a-z0-9]|企微号|加微[信:]?[a-z0-9_]|wechat|weixin|手机号?|电话|联系我|客户(?:姓名|资料|原话)|wxid|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)0[1-9]\d{8,10}(?!\d)/i
const amount = /[¥$€£]|金额|预算|单价|消耗|空耗|花费|成本|现金|微信豆|人民币|费用|支出|回款|营收|cpm|spend|costper|[0-9零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬億]+(?:元|圆|块|角|毛|分錢|分钱)|[0-9]+分(?!钟)/i
export function cleanText(value,financial = false,secrets = [],limit = 1500) {
  if (typeof value !== 'string') return null
  const text = value.normalize('NFC').replace(/[\p{Cf}\p{Cc}]/gu,' ').trim()
  const compact = text.normalize('NFKC').replace(/[\s_\-()]/gu,'')
  const tight = compact.replace(/[./:]/g,'')
  if (!compact || sensitive.test(compact) || sensitive.test(tight) || !financial && (amount.test(compact) || /targeting/i.test(tight))
    || /(?:sk|cli|app)[-_][a-z0-9]{12,}/i.test(text)
    || secrets.some(key => key && tight.includes(String(key).normalize('NFKC').replace(/[\s._\-()/:]/gu,'')))) return null
  if (text.length > limit) throw new Error('Split long text before syncing')
  return text
}

export function approvedLink(value,origins,secrets = []) {
  if (typeof value !== 'string' || !Array.isArray(origins)) return null
  const url = URL.parse(value)
  if (url?.protocol !== 'https:' || !origins.includes(url.origin) || url.username || url.password ||
    url.search || url.hash || !/^\/[a-zA-Z0-9_/-]+$/.test(url.pathname) ||
    !cleanText(url.pathname,false,secrets)) return null
  return url.href
}

function transcriptOf(dossier) {
  const card = dossier.videoCard
  if (card != null && (card.tenantId !== dossier.tenantId || card.videoId !== dossier.videoId
    || card.version !== dossier.version || card.transcript != null && (!validId(card.assignedEditorId)
    || card.transcript.uploadedBy !== card.assignedEditorId || typeof card.transcript.text !== 'string')))
    throw new Error('Unverified editor transcript')
  return [
    ['剪辑上传稿',card?.transcript?.text ?? dossier.editorTranscript],
    ['人工录入',dossier.transcript],
    ['豆包转写',dossier.doubaoTranscript],
  ].find(([,text]) => typeof text === 'string' && text.trim()) ?? ['待核',null]
}

export function displayTitle(dossier,policy = FULL) {
  const day = businessDay(dossier.businessDate)
  const topic = dossier.approvedTopic
  if (typeof topic !== 'string') throw new Error('Missing approved topic')
  // Preserve joiners only within emoji sequences.
  const clean = topic.normalize('NFC').replace(/[\p{Cc}\p{Cf}\u034F]/gu,
    (m,i,s) => m === '\u200D' && /\p{Extended_Pictographic}\uFE0F?$/u.test(s.slice(0,i))
      && /^\p{Extended_Pictographic}/u.test(s.slice(i+1)) ? m : '').replace(/\s+/gu,' ').trim()
  if (!cleanText(clean,policy === FULL,[dossier.passcode,dossier.password,dossier.secret,dossier.share?.passcode])
    || /full|sanitized|\d{13}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i.test(clean.normalize('NFKC')))
    throw new Error('Invalid approved topic')
  const pieces = new Intl.Segmenter('zh',{ granularity: 'grapheme' }).segment(clean)
  return day.slice(5) + '｜' + [...pieces].slice(0,48).map(x => x.segment).join('').trimEnd()
}

export function projectDossier(dossier, projectionPolicy = FULL, approvedOrigins) {
  const { videoId, mode, analysis } = dossier
  buildExternalWritingBrief({ videoId, skeleton: [] })
  if (![FULL,SAFE].includes(projectionPolicy) || !['paid','organic'].includes(mode))
    throw new Error('Invalid dossier scope')
  const financial = projectionPolicy === FULL && mode === 'paid'
  const source = dossier.metrics ?? dossier
  const mixed = source.attribution === 'mixed_unattributed' || source.isMultiCreative === true
  const secrets = [dossier.passcode,dossier.password,dossier.secret,dossier.share?.passcode]
  const longText = value => cleanText(value,financial,secrets,30000) ?? '待核'
  const safe = value => cleanText(value,financial,secrets) ?? '待核'
  const [transcriptSource,transcript] = transcriptOf(dossier)
  const videoEntry = approvedLink(dossier.videoUrl,approvedOrigins,secrets) ?? safe(dossier.videoEntry)
  const count = n => {
    if (n == null) return null
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid counter')
    return n
  }
  const number = n => {
    if (n == null) return null
    if (!Number.isFinite(n) || Math.abs(n) > 1e6) throw new Error('Invalid measurement')
    return n
  }
  const fields = mode === 'organic' ? ['completions','retained']
    : ['paidPlays','clickPeople','clickCount','addPeople','addCount','totalLeads','impressions']
  fields.push('totalPlays','organicPlays','naturalOrganicPlays','shares')
  if (financial) fields.push('spendFen','idleSpendFen','budgetFen','cashFen','beansFen','beansCount')
  const m = Object.fromEntries(fields.map(k => [k, mixed ? null : count(source[k])]))
  m.completionPct = mixed ? null : number(source.completionPct)
  m.retentionPct = mixed ? null : number(source.retentionPct)
  if (mode === 'paid') {
    const r = calculateMetrics(m)
    m.clickedToAddedPct = r.clickedToAddedPct
    m.addsPer100ClicksPct = r.addsPer100ClicksPct
    m.leadYieldPct = r.leadYieldPct
    m.addsPer10kPaid = r.addsPer10kPaid
    if (financial) Object.assign(m, r)
  }
  if (analysis) validateAiAnalysisOutput(analysis, dossier.evidenceIds ?? [])
  if (financial && dossier.campaignReview) {
    validateCampaignReviewOutput(dossier.campaignReview, [...(dossier.evidenceIds ?? []), ...(dossier.campaignEvidenceIds ?? [])])
  }
  const verdict = safe(analysis?.verdict?.text ?? dossier.verdict)
  const craft = dossier.craft ?? {}
  const checks = [['时长', 'durationSec',' s'],['帧率','fps',' fps'],['综合响度','lufs',' LUFS'],
    ['音频峰值','peakDb',' dB'],['切镜次数','cuts',' 次'],['静音时长','silenceSec',' s']]
    .map(([name,key,unit]) => [name, display(number(craft[key]), unit)])
  const funnel = mode === 'organic'
    ? [['自然播放',m.organicPlays],['留存',m.retentionPct,'%'],['完播',m.completionPct,'%'],['分享',m.shares]]
    : [['付费播放',m.paidPlays],['点击人数',m.clickPeople],['添加人数',m.addPeople],['有效咨询',count(dossier.sales?.valid)]]
  const story = acts.map((name,i) => {
    const act = dossier.story?.[i]
    return [name, display(number(act?.startSec),'s'), safe(act?.visual), safe(act?.purpose)]
  })
  return { videoEntry, transcriptSource, transcript: longText(transcript), videoId, mode, financial, longText, safe, count, number, m, checks, funnel, verdict, story }
}
