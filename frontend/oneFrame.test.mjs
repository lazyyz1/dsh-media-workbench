import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readOneTab} from './oneFrame.mjs'
function setup(surface,fail=false) {
 let stopped=0,drawn=0,output=0
 const track={getSettings:()=>({displaySurface:surface}),stop(){stopped++;this.readyState='ended'}}
 const stream={getTracks:()=>[track],getVideoTracks:()=>[track]}
 return {devices:{async getDisplayMedia(opts){assert.equal(opts.audio,false);return stream}},
 doc:{createElement(tag){
  if(tag==='video')return {videoWidth:1280,videoHeight:720,play:async()=>{if(fail)throw Error('playback failed')}}
  assert.equal(tag,'canvas')
  return {getContext:()=>({drawImage(){drawn++}}),toBlob(cb){assert.equal(stopped,1);output++;cb(new Blob(['test']))}}
 }}, counts:()=>[stopped,drawn,output]}
}
test('单标签页仅取一帧，转图片前先释放共享',async()=>{
 const x=setup('browser');assert.equal((await readOneTab(x.devices,x.doc)).size,4)
 assert.deepEqual(x.counts(),[1,1,1])
})
test('拒绝桌面、窗口与未知来源，未取图即释放',async()=>{
 for(const source of ['monitor','window',undefined]){
  const x=setup(source);await assert.rejects(readOneTab(x.devices,x.doc),/仅识别/)
  assert.deepEqual(x.counts(),[1,0,0])
 }
})
test('播放失败时也释放共享，不支持则提示截图',async()=>{
 const x=setup('browser',true);await assert.rejects(readOneTab(x.devices,x.doc),/playback failed/)
 assert.deepEqual(x.counts(),[1,0,0]);await assert.rejects(readOneTab({},x.doc),/截图/)
})