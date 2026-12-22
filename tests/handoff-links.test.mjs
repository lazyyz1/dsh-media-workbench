import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHandoffLink as parse,parseCloudLink,redactPasscodeText } from '../shared/parsers/cloud-links.mjs'

const url = 'https://pan.baidu.com/s/TEST-raw_01'
const tail = '--来自百度网盘超级会员v5的分享'
test('PC 尾注换行或粘连只取完整四位，独立脱敏保留宽覆盖',()=>{
  for (const sep of ['\n','\r\n','',' ']) {
    const text = ['通过百度网盘分享的文件：TEST-raw.mp4','链接：'+url+' 提取码：8x9y',tail].join(sep)
    assert.deepEqual(parse(text),{cleanUrl:url,passcode:'8x9y'})
    assert.equal(parseCloudLink(text).passcode,'8x9y')
    assert.doesNotMatch(redactPasscodeText(text),/8x9y/)
  }
  for (const token of ['','8x9','8x9y--','8x9yz','8x9y!bad','8x9y%','8x9y其他','8x9y'+tail+'坏','8x9y --bad'])
    assert.throws(()=>parse(url+'提取码：'+token))
})
test('百度手机、微信、同码与阿里精确路径规范化，重析幂等',()=>{
  for (const [path,code] of [[url,'A3bc'],['https://pan.baidu.com/wap/init?surl=TEST_1','A3bc']]) {
    for (const text of [path+(path===url?'?':'&')+'pwd=A3bc&from=1022817a&shfl=shareset#pwd=A3bc',
      path+'提取码：A3bc','【链接】'+path+'，提取码：A3bc。',path+'#A3bc']) {
      assert.deepEqual(parse(text),{cleanUrl:path,passcode:code})
      assert.deepEqual(parse(parse(text).cleanUrl),{cleanUrl:path,passcode:null})
    }
  }
  for (const domain of ['www.alipan.com','www.aliyundrive.com']) {
    const link = 'https://'+domain+'/s/TEST_1'
    assert.deepEqual(parse(link+' 提取码：AB-12'),{cleanUrl:link,passcode:'AB-12'})
    assert.throws(()=>parse(link+'?shfl=shareset'))
  }
})
test('拒绝协议混淆、显式端口、异常路径、未知参数、重复键及旧供应商',()=>{
  for (const host of ['pan.baidu.com:443','pan.baidu.com:8080','pan.baidu.com.','pan.baidu.com.evil','user@pan.baidu.com',
    'pan.quark.cn','eyun.baidu.com','tenant.feishu.cn','example.invalid','www.aliPan.com:443'])
    assert.throws(()=>parse(url.replace('pan.baidu.com',host)))
  for (const path of ['/','/home','/s/a/../b','/s/a%20b','/s/a%2Fb','/s/a%ZZ','/s/a\\b','/s/a\u200bb',
    '/wap/init','/wap/init?surl=a&surl=b','/s/a?from=','/s/a?from=too.long','/s/a?shfl=other',
    '/s/a?surl=X','/s/a?origin=app','/s/a?pwd=abcd&pwd=abcd','/s/a?pwd=abcd&PWD=abcd','/s/a?pwd=',
    '/s/a?pwd=abcd#pwd=1234','/s/a?pwd=abcd 提取码:AAAA','/s/a#pwd=abcd!','/s/a#pwd=%','/s/a?x=1'])
    assert.throws(()=>parse('https://pan.baidu.com'+path),path)
  for (const text of [url.replace('https','http'),'x'+url,url+' '+url,url+' 提取码：','a'.repeat(8192)+url,
    url+'?pwd=TEST',url+'?pwd=abcd!','ftp://example.invalid '+url]) assert.throws(()=>parse(text))
  assert.equal(parse('https://example.invalid/test',{offline:true}).passcode,null)
})

test('单片和同场交接支持百度客户端尾注，保留相同查询码核验并拒绝冲突',()=>{
  for(const join of ['\n','\r\n',' ','']){
    for(const ending of ['--来自百度网盘客户端','--来自百度网盘超级会员v5的分享','--来自百度网盘超级会员v8的分享','--来自百度网盘的分享']){
      const text=['通过网盘分享的文件：TEST-口播.mp4','链接：'+url+'?pwd=A9dX','提取码：A9dX',ending].join(join)
      assert.deepEqual(parse(text),{cleanUrl:url,passcode:'A9dX'})
      assert.equal(parseCloudLink(text).passcode,'A9dX')
      assert.doesNotMatch(redactPasscodeText(text),/A9dX/)
      assert.throws(()=>parse(text.replace('pwd=A9dX','pwd=AAAA')))
      assert.throws(()=>parse(text+' 还有其他内容'))
      assert.throws(()=>parse(text.replace('提取码：A9dX','提取码：A9dXb')))
    }
  }
  for(const tail of ['--来自百度网盘客户端隐藏', '--来自网盘客户端','--来自百度网盘超级会员v0的分享','--来自百度网盘客户端 提取码:XXXX'])
    assert.throws(()=>parse(url+' 提取码：A9dX'+tail))
  assert.throws(()=>parse('https://www.alipan.com/s/TEST-clip 提取码：A9dX--来自百度网盘客户端'))
})
