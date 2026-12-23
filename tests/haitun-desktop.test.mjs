import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import policy from '../desktop/policy.cjs'
const {originFor,officeDocument,siteDocument,principal,checkRequest,acceptReport,failure,reportUrl}=policy
const origin='https://office.example.invalid'
test('桌面海豚只允许部署域名、主窗口和固定报表页',()=>{
  assert.equal(originFor(origin),origin)
  assert.equal(originFor('http://127.0.0.1:41230',true),'http://127.0.0.1:41230')
  for(const v of ['http://127.0.0.1:41230','http://office.example.invalid',origin+'/fake',origin+'#secret','https://owner@office.example.invalid'])assert.throws(()=>originFor(v))
  assert.ok(officeDocument(origin+'/media/ads#ads',origin))
  for(const v of [origin+'/media/api/v1/me',origin+'/media/ads?u=1','https://office.example.invalid.attacker.invalid/media',origin+'/media/assets/a'])assert.equal(officeDocument(v,origin),false)
  assert.ok(siteDocument(reportUrl,true))
  for(const v of ['https://www.ieh5.com/home/index/index','https://www.ieh5.com.invalid/home/short-video/launch-data/launch-data',
    'http://www.ieh5.com/home/short-video/launch-data/launch-data','https://open.weixin.qq.com/','file:///notallowed'])assert.equal(siteDocument(v,true),false)
})
test('桌面登录按主体与任期隔离，缺少资金或岗位授权时拒绝打开',()=>{
  const me={personId:'buyer',tenantId:'team',navigation:['funds'],domainRoles:['media_buyer'],canViewFunds:true,employmentEpoch:1,grantVersion:1,authzVersion:1}
  const key=principal(me,origin)
  assert.equal(principal(me,origin),key)
  assert.notEqual(principal(me,'other-office'),key)
  for(const field of ['personId','tenantId','employmentEpoch','grantVersion','authzVersion']){
    assert.notEqual(principal({...me,[field]:typeof me[field]==='number'?2:'another'},origin),key)
  }
  assert.ok(principal({...me,employmentEpoch:0},origin))
  for(const bad of [{canViewFunds:false},{navigation:[]},{domainRoles:['editor']},{employmentEpoch:-1},{grantVersion:0},{authzVersion:0},{desktopCapabilities:{haitun:false}},{}]){
    assert.throws(()=>principal(Object.keys(bad).length?{...me,...bad}:bad,origin),/NO_ACCESS/)
  }
})
test('同步只接受日参数，拒绝任意地址、其它日期、缺行和超大报表',()=>{
  const day='2026-12-22'
  checkRequest('sync',{day})
  for(const body of [{day,url:origin},{day:'2026-02-30'},null])assert.throws(()=>checkRequest('sync',body))
  assert.throws(()=>checkRequest('navigate',null))
  assert.throws(()=>checkRequest('open',{code:'arbitrary'}))
  const data={source:'ieh5:short-video:contacts:v1',basis:'同步时间',scope:'全部投放号',report:'视频计划',headers:['标题'],day,totalRows:1,rows:[['演示片']]}
  assert.equal(acceptReport(data,day),data)
  for(const bad of [{day:'2026-12-21'},{totalRows:2},{basis:'创建时间'},{rows:[['x'.repeat(15000)]]},{rows:[[]]}])assert.throws(()=>acceptReport({...data,...bad},day))
  assert.ok(!JSON.stringify(failure('sensitive-value')).includes('sensitive-value'))
})
test('预加载只给主文档三种操作，每次真实点击只可消费一次',async()=>{
  const src=readFileSync(new URL('../desktop/preload.cjs',import.meta.url),'utf8')
  let click,bridge
  const calls=[]
  const context={contextBridge:{exposeInMainWorld:(k,v)=>{assert.equal(k,'harnessHaitun');bridge=v}},
    ipcRenderer:{invoke:(...args)=>{calls.push(args);return Promise.resolve({ok:true})}}}
  function run(isMainFrame,pathname){
    runInNewContext(src,{require:k=>{assert.equal(k,'electron');return context},
      window:{addEventListener:(event,fn)=>{assert.equal(event,'click');click=fn}},
      process:{isMainFrame},document:{visibilityState:'visible'},location:{pathname},performance:{now:()=>20}})
  }
  run(false,'/media/ads')
  run(true,'/home/short-video/launch-data/launch-data')
  assert.equal(bridge,undefined)
  run(true,'/media/ads')
  assert.deepEqual(Object.keys(bridge).sort(),['disconnect','open','sync'])
  click({isTrusted:false})
  assert.equal((await bridge.open()).ok,false)
  click({isTrusted:true})
  assert.equal((await bridge.sync({day:'2026-12-22',url:'ignored'})).ok,true)
  assert.equal((await bridge.disconnect()).ok,false)
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['dsh:media:haitun','sync',{day:'2026-12-22'}]])
})
