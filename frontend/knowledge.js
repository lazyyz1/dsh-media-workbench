import {current} from './session'
export const online=true
export const lessons=()=>(current()?.lessons??[]).map(r=>({...r,short:r.action,proof:{channel:current().db.cards.find(x=>x.id===r.videoId)?.receipts[0]?.platform||'作品'},verdict:'待验证',created:r.updatedAt,owner:'团队经验'}))
export const useLibrary=()=>({items:lessons(),state:'ready'})
export const refresh=()=>current().reload()
