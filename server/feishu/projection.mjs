import { calculateMetrics } from '../../shared/metrics/calculator.mjs'
import { buildExternalWritingBrief, validateAiAnalysisOutput } from '../../shared/contracts/dossier-v2.mjs'

export const display = (n, suffix = '') => n == null ? '待核' : String(n) + suffix
export const money = n => n == null ? '待核' : '¥' + Math.floor(n / 100) + '.' + String(n % 100).padStart(2,'0')
export const acts = ['开场','需求','方案','验证','引导']
export function projectDossier(dossier, visibilityTier) {
  const { videoId, mode, analysis } = dossier
  buildExternalWritingBrief({ videoId, skeleton: [] })
  if (!['full','sanitized'].includes(visibilityTier) || !['paid','organic'].includes(mode))
    throw new Error('Invalid dossier scope')
  const financial = visibilityTier === 'full' && mode === 'paid'
  const source = dossier.metrics ?? dossier
  const mixed = source.attribution === 'mixed_unattributed' || source.isMultiCreative === true
  const safe = value => {
    if (typeof value !== 'string' || !value.trim()) return '待核'
    const text = value.normalize('NFC').replace(/[\p{Cf}\p{Cc}]/gu, ' ').trim()
    const compact = text.normalize('NFKC').replace(/[\s._-]/g,'')
    if (/@|https?:|www|提取码|取件码|访问码|密码|口令|passcode|password|pwd|accesscode|微信号|手机号|电话|wxid|1[3-9]\d{9}/i.test(compact)
        || !financial && /[¥$]|金额|预算|单价|消耗|空耗|成本|现金|微信豆|cpm|spend|costper|\d+(?:\.\d+)?元/i.test(compact)
        || dossier.passcode && text.includes(dossier.passcode)) return '待核'
    if (text.length > 1500) throw new Error('Split long text before syncing')
    return text
  }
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
  const fields = mode === 'organic' ? ['organicPlays','shares','completions','retained']
    : ['paidPlays','clickPeople','clickCount','addPeople','addCount','totalLeads','impressions']
  if (financial) fields.push('spendFen','idleSpendFen','budgetFen')
  const m = Object.fromEntries(fields.map(k => [k, mixed ? null : count(source[k])]))
  if (mode === 'organic') {
    m.completionPct = number(source.completionPct)
    m.retentionPct = number(source.retentionPct)
  } else {
    const r = calculateMetrics(m)
    m.clickedToAddedPct = r.clickedToAddedPct
    m.addsPer10kPaid = r.addsPer10kPaid
    if (financial) Object.assign(m, r)
  }
  if (analysis) validateAiAnalysisOutput(analysis, dossier.evidenceIds ?? [])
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
  return { videoId, mode, financial, safe, count, number, m, checks, funnel, verdict, story }
}
