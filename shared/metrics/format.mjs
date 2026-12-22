const safe=n=>Number.isSafeInteger(n) && n>=0
export function total(values,format=String) {
  let sum=0,missing=0
  for (const n of values) {
    if (n==null) missing++
    else if (!safe(n) || !safe(sum+n)) return {value:null,note:'数据异常'}
    else sum+=n
  }
  if (missing===values.length) return {value:null}
  if (missing) return {value:null,note:'已知部分 '+format(sum)+'，'+missing+' 条缺失'}
  return {value:sum}
}
export function money(n) {
  if (n==null) return '—'
  if (!safe(n)) return '数据异常'
  const digits=String(n).padStart(3,'0')
  return '¥'+digits.slice(0,-2)+'.'+digits.slice(-2)
}
export const funds={cashSpendFen:'现金消耗',wechatBeansQty:'微信豆数量',wechatBeansFen:'微信豆金额',budgetFen:'预算',emptySpendFen:'空耗'}
export const plays={totalPlays:'总播放',paidPlays:'付费播放',organicPlays:'自然播放'}
export const adds={platformAddUsers:'平台添加人数',platformAddTimes:'平台添加次数'}
export const format=(key,n)=>key.endsWith('Fen') ? money(n) : n==null ? '—' :
  !safe(n) ? '数据异常' : String(n)+(key==='wechatBeansQty' ? ' 豆' : '')

export function metrics(rows,sales,start,end) {
  const inRange=r=>r.businessDate>=start && r.businessDate<=end
  const scope=rows.filter(inRange)
  const exact=scope.filter(r=>r.stagingStatus==='confirmed' && r.windowKind==='daily' && r.attributionLevel==='exact_video')
  const direction=kind=>exact.filter(r=>r.financial?.direction===kind)
  const debits=direction('debit')
  const values={}
  for (const key of Object.keys(funds)) values[key]=total(debits.map(r=>r.financial[key]),n=>format(key,n))
  for (const key of Object.keys({...plays,...adds})) values[key]=total(exact.map(r=>r[key]))
  const counts={candidate:0,confirmed:0,rejected:0,conflict_halted:0}
  for (const r of scope) if (Object.hasOwn(counts,r.stagingStatus)) counts[r.stagingStatus]++
  return {values,counts,debits,credits:direction('credit'),adjustments:direction('adjustment'),
    mixed:scope.filter(r=>r.attributionLevel==='mixed_unattributed'),cumulative:scope.filter(r=>r.windowKind==='cumulative'),
    sales:sales.filter(inRange)}
}
