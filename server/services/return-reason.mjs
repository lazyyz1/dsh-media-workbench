import {check,clean,evidence} from './workflow.mjs'

// Reasons are short team-visible instructions, never raw share text or a
// financial report. Only the validated text may enter a business receipt.
export function returnReason(value) {
  const text=clean(value,300)
  const normalized=text.normalize('NFKC').replace(/\s/gu,'')
  const privateText=/[\p{Cf}]|@|:\/{2}|www\.|[a-z0-9-]+\.[a-z]{2,}\b|提取[码碼]|密[码碼]|验证码|口令|token|secret|api[_-]?key|授权码|电话号|客户原话|微信号|(?:\d[._-]*){9}/iu
  const amount=/[¥$]|预算|消耗金额|投流金额|单价|花费|[0-9一二三四五六七八九十百千万两]+(?:元|块|分[钱錢]|豆)/u
  const accessCode=/\b(?!(?:\d{3,4}p|\d{1,3}fps|h26[45])\b)(?=[a-z0-9_-]*[a-z])(?=[a-z0-9_-]*\d)[a-z0-9_-]{4,12}\b/i
  check(!privateText.test(normalized) && !amount.test(normalized) && !accessCode.test(text),'SENSITIVE_TEXT')
  return text
}

export function readReason(ctx,action,objectId,videoId) {
  const result=evidence(ctx,action,objectId)
  return result?.videoId===videoId && result.returnReason ? returnReason(result.returnReason) : null
}
