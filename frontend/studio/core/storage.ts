import {latest,type DB,type Card} from './model'
import {projectedCard} from './projection'
import {current} from '../../session'
const preferences=new Map<string,string>()
export const saved=(k:string)=>preferences.get(k)??''
export const remember=(k:string,v:string)=>{if(v) preferences.set(k,v); else preferences.delete(k)}
export const readDB=()=>structuredClone(current().db)
export function snapshotScript(c: Card, origin: Card['scriptVersions'][number]['origin'], by?: string) {
  const { title, body, ip, shots, caption, original, coverTitle, revision } = c
  c.scriptVersions.push({
    title,
    body,
    ip,
    shots: structuredClone(shots),
    caption,
    original,
    coverTitle,
    revision,
    origin,
    ...(by ? { by, at: new Date().toISOString() } : {}),
    feedback: c.feedback,
  })
}
export const configOf = ({ members, accounts, defaults }: DB) => ({ members, accounts, defaults })
function stable(x: unknown): string {
  return JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
export const same = (a: unknown, b: unknown) => stable(a) === stable(b)
export function currentCard(d: DB, c: Card) {
  const x = d.cards.find((x) => x.id === c.id)
  if (
    !x ||
    x.rowVersion !== c.rowVersion ||
    latest(x)?.id !== latest(c)?.id ||
    (!same(x, c) && !same(projectedCard(x), c))
  )
    throw Error('《' + c.title + '》卡片已更新，请重新核对')
  return x
}
