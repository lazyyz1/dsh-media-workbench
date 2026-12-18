// Always build from synthetic fixtures, even if a developer has real exports nearby.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

export const out = new URL('./generated/', import.meta.url)
const destination = fileURLToPath(out)
const ffmpeg = (...args) => execFileSync('ffmpeg', [
  '-nostdin', '-loglevel', 'error', '-y', ...args
], { cwd: destination })
export function generateMedia() {
  fs.mkdirSync(out,{recursive:true})
  ffmpeg('-f','lavfi','-i','testsrc=size=216x384:rate=4:duration=112',
    '-vcodec','libx264','-pix_fmt','yuv420p','-g','8','-crf','30','-an','-movflags','+faststart','demo.mp4')
  ffmpeg('-i','demo.mp4','-vf','fps=1/5','-frames:v','15','thumb-%02d.jpg')
}
export const cover = i => fs.readFileSync(new URL('thumb-'+String(i).padStart(2,'0')+'.jpg',out)).toString('base64')
export function makeData(){
  const titles=['试听课后家长最常问什么','一张表准备校区开放日','周末的科学实验','如何设计课程反馈','纸桥能承受多少重量','招生前先看课程展示','三分钟体验机械臂','家长会怎么讲']
  const lib=titles.map((title,i)=>{
    const id=i+1
    const spend=[12000,9600,6400,4900,3300,0,0,0][i]
    const adds=[3,2,0,1,0,0,0,0][i]
    const visitors=spend?36-i*4:0
    const totals={spend,adds,visitors,clicks:visitors+(spend?3:0),views:14000-i*1170,
      shares:25-i,follows:42-i,likes:68-i,comments:9-i,saves:12-i,cost:adds?Math.round(spend/adds):null}
    const key='demo-'+id, stamp='2026-12-17 14:22:00'
    return {id,cover:cover(id),title,caption:title,owner:[3,5,7].includes(id)?'示例课堂':'示例校区',
      published:'2026-12-16 '+(10+i)+':00:00',approved:spend?1:0,
      flight:spend?{id:key,start:'2026-12-17 08:00',end:null,goal:'成功添加通讯录',state:'演示'}:null,
      details:spend?[{key,spend,adds,stamp}]:[],daily:spend?{...totals}:null,totals}
  })
  function sum(field){
    const rows=lib.map(v=>v[field]).filter(Boolean)
    const total=Object.fromEntries(['spend','views','visitors','clicks','adds','follows','shares']
      .map(key=>[key, rows.reduce((n,r)=>n+r[key],0)]))
    return {...total,cost:Math.round(total.spend/total.adds),paid:rows.filter(r=>r.spend>0).length,
      actions:rows.filter(r=>r.adds>0).length}
  }
  const ids=['v1_f1_badge','v1_f2_screen','v1_f3_cta','v2_f1_title','v2_f2_broll','v2_f3_class','v3_f1_xet','v3_f2_walk','v3_f3_cta']
  return {lib,stats:{daily:sum('daily'),totals:sum('totals')},
    earlier:{spend:31000,visitors:110,views:42600,adds:5,cost:6200},
    dossierFrames:Object.fromEntries(ids.map((key,i)=>[key,'data:image/jpeg;base64,'+cover(i+1)]))}
}
export function markup(){
  const video=fs.readFileSync(new URL('demo.mp4',out)).toString('base64')
  const tag=(id,content)=>'<script type="application/octet-stream" id="'+id+'">'+content+'</script>'
  return [1,2,3].map(i=>tag('local-'+i,video)).join('')+
    Array.from({length:15},(_,i)=>tag('cover-'+(i<12?i+1:'film'+(i-11)),cover(i+1))).join('')
}
