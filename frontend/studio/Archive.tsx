import type {Card,DetailProps} from './model'
const tagFor = (c: Card) => c.retro?.tag || '未复盘'
export function Parent({ p }: { p: DetailProps }) {
  const { c, db } = p
  if (!c.parentId) return null
  const parent = db.cards.find((x) => x.id === c.parentId)
  const ids = new Set([c.id])
  let x = parent
  while (x) {
    if (ids.has(x.id)) return <small>母片关联异常，已停止回溯</small>
    ids.add(x.id)
    x = db.cards.find((t) => t.id === x?.parentId)
  }
  return parent ? (
    <button className="link3" onClick={() => p.open(parent.id)}>
      回看母片 · {parent.title} · {tagFor(parent)}
    </button>
  ) : (
    <small>母片暂不可用</small>
  )
}
export function Retrospective({p}:{p:DetailProps}){
 const {c}=p
 return <section className="stack slim mutebox">
    <div className="between"><b>作品复盘</b>
     <button className="link3" onClick={()=>location.hash='#dossier/'+c.id}>一视频一档</button></div>
    {c.workbench.allowedActions.includes('remake.submit')&&<button className="btn" onClick={()=>location.hash='#dossier/'+c.id+'/remake'}>用这条作品做新稿</button>}
 </section>
}
