export const today=(now=Date.now())=>new Date(now+8*3600000).toISOString().slice(0,10)
export const shift=(day,n)=>new Date(Date.parse(day+'T00:00Z')+86400000*n).toISOString().slice(0,10)
export function week(day,offset=0) {
  const monday=7*offset-(new Date(day+'T00:00Z').getUTCDay()+6)%7
  return Array.from({length:7},(_,i)=>shift(day,monday+i))
}
export const minutes=time=>time ? parseInt(time.slice(0,2),10)*60+parseInt(time.slice(3),10) : null
export const clock=n=>n==null ? '' : [Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':')
export const overlaps=(a,b,c,d)=>[a,b,c,d].every(Number.isInteger) && a<d && c<b
export function slot({scheduledDate,editWindowStartMin:a,editWindowEndMin:b}) {
  if (a==null && b==null) return scheduledDate ? '时段待定' : '未排期'
  if (!scheduledDate || a==null || b==null || a>=b) return '时段异常'
  return clock(a)+'–'+clock(b)
}
