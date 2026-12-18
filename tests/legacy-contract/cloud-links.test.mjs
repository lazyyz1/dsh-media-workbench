import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCloudLink, classifyLink, redactPasscodeText } from '../../shared/parsers/cloud-links.mjs'

const link = 'https://example.invalid/s/raw'
test('从分享文案、参数与片段拆码，保留非密参数', () => {
  for (const text of ['原片 ' + link + ' 提取码：a3b8', link + '提取码：a3b8', link + '?pwd=a3b8', link + '#a3b8',
    link + '#passcode=a3b8', link + '?p%77d=a3b8 访问码 a3b8']) {
    assert.deepEqual(parseCloudLink(text), { cleanUrl: link, passcode: 'a3b8', platform: 'cloud', kind: 'share' })
    assert.doesNotMatch(redactPasscodeText(text), /a3b8/)
  }
  assert.equal(parseCloudLink(link + '?x=1&password=a3b8').cleanUrl, link + '?x=1')
  assert.equal(parseCloudLink(link).passcode, null)
  assert.doesNotMatch(redactPasscodeText('取件码：a3b8 密码 b123 访问码=1111 pwd=c456'), /a3b8|b123|1111|c456/)
})

test('拒绝无链接、多协议、凭证、端口及冲突提取码', () => {
  for (const text of ['', link + ' ' + link, link.replace('https:', 'http:'), link + '?pwd=abc 提取码 def',
    link.replace('example', 'user:pass@example'), link.replace('invalid', 'invalid:1234'), link + '?pwd=ab'])
    assert.throws(() => parseCloudLink(text))
})

test('按精确域名与作品路径识别视频号、抖音和云盘，拒绝仿冒后缀', () => {
  assert.equal(classifyLink('weixin.qq.com', '/sph/test').platform, 'wechat_channels')
  assert.equal(classifyLink('v.douyin.com', '/trial/').platform, 'douyin')
  assert.equal(classifyLink('www.douyin.com', '/share/video/123').kind, 'post')
  assert.equal(classifyLink('pan.baidu.com', '/s/test').kind, 'share')
  assert.equal(classifyLink('weixin.qq.com', '/login').kind, 'unknown')
  assert.equal(classifyLink('v.douyin.com.example.invalid', '/trial').kind, 'unknown')
})
