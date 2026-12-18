import fs from 'node:fs'
import {cover,out,generateMedia} from '../demo.mjs'
import {id,clips,historic,asPacket,asMarkdown,formattedScript,briefText,exercises} from './record.mjs'
const folder=new URL('./',import.meta.url)
export function frameSet(){
 if(!fs.existsSync(new URL("thumb-15.jpg",out)))generateMedia()
 return Object.fromEntries([...new Set([...clips.map(c=>c.frame),'0.80'])].map(f=>[f,'data:image/jpeg;base64,'+cover(Math.min(15,Math.floor(Number(f)/5)+1))]))
}
export function writeDossier(es,deps){
 const raw=fs.readFileSync(new URL('demo.mp4',out))

 const bundle=es.buildSync({entryPoints:[decodeURIComponent(new URL('offline.jsx',folder).pathname).replace(/^\/(?=[A-Za-z]:)/,'')],write:false,jsx:'automatic',platform:'browser',charset:'utf8',format:'iife',bundle:true,minify:true,nodePaths:[deps],define:{'process.env.NODE_ENV':'"production"'}})
 const js=bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
 const css=fs.readFileSync(new URL('dossier.css',folder),'utf8')
 const page='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>林老师 · 一视频一档</title><style>body{margin:0}'+css+'</style></head><body><div style="text-align:center;background:#fff2cf;padding:6px">演示版 · 模拟案例和测试图，无真实音视频</div><div id="root"></div><script type="application/octet-stream" id="local-1">'+raw.toString('base64')+'</script><script>const DATA='+JSON.stringify({dzImages:frameSet()})+';'+js+'</script></body></html>'
 const write=(name,data)=>fs.writeFileSync(new URL(name,folder),data)
 write(id+'-一视频一档.html',page)
 write(id+'-完整复盘.md',asMarkdown())
 write(id+'-结构化档案.json',JSON.stringify(asPacket(),null,2))
 write(id+'-外部写稿参考.md',briefText(exercises[2]))
 write(id+'-编程课示范稿.md',formattedScript())
 console.log('单片样例',id,Buffer.byteLength(page))
}
