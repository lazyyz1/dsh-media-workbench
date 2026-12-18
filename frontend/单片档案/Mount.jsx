import React from 'react'
import {Dossier} from './Dossier'
import {id,sourceId} from './record.mjs'
import {canOperate,canWrite,userContext,destination} from '../MediaNav'
import {makeURL} from '../bridge'
import {useLibrary,saveLesson} from '../knowledge'
import {previewSource} from '../拍剪联调/media'
import {activeCard} from '../拍剪联调/model'
export function DossierMount(){
 const {db,me}=userContext()
 const {items}=useLibrary(false)
 const library=()=>{location.hash=canWrite(me)?makeURL(me.id,{page:'library'}):destination(me,'ops')}
 if(!me)return <p>请先从工作台登录。</p>
 if(!canOperate(me))return <div className="vx"><div className="vx-guard"><b>完整经营档案仅对有权限的成员开放。</b><button className="vx-outline" onClick={()=>location.hash=makeURL(me.id,{page:'library'})}>返回我的作品库</button></div></div>
 const saved=items.find(r=>r.key==='dossier-'+id)
 const next=()=>{location.hash=makeURL(me.id,{page:'board',topic:'1',source:sourceId,goal:'paid',lesson:id,fromDossier:'1'})}
 const children=()=>db.cards.filter(c=>activeCard(c)&&!c.loop?.example&&(c.loop?.from===sourceId||c.loop?.refs?.some(x=>x.source===sourceId)))
 return <Dossier person={me.id} back={library} src={()=>previewSource('media/1.mp4')} writer={canWrite(me)} writeNext={canWrite(me)?next:null} createLesson={saveLesson} saved={saved} getChildren={children}/>
}
