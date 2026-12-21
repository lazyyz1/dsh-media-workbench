import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTranscript } from '../shared/parsers/transcript.mjs'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'

const srt = '1\n00:00:00,012 --> 00:00:02,007\n第一行\n第二行\n\n2\n00:00:02,007 --> 01:02:03,456\n结束'
test('SRT 逐毫秒解析，多行字幕、BOM、CRLF 和 UTF-8 字节输入一致', () => {
  const result = parseTranscript('srt', srt)
  assert.deepEqual(parseTranscript('.SRT', Buffer.from('\ufeff'+srt.replaceAll('\n','\r\n'))),result)
  assert.deepEqual(result.segments,[
    { index:1,startMs:12,endMs:2007,text:'第一行\n第二行' },
    { index:2,startMs:2007,endMs:3723456,text:'结束' },
  ])
  assert.equal(result.durationMs,3723456)
  assert.equal(result.contentText,'第一行\n第二行\n结束')
  assert.equal(result.contentSha256,sha256(result.contentText))
})

test('WebVTT 支持可选标识、设置、注释与短时间码，清理字幕标记', () => {
  const input = 'WEBVTT\n\nNOTE example\n\ncue-A\n01:02.003 --> 00:01:03.040 align:start\n<b>片段</b>'
  const result = parseTranscript('vtt',input)
  assert.deepEqual(result.segments,[{ index:1,startMs:62003,endMs:63040,text:'片段' }])
  assert.equal(result.contentText,'片段')
  assert.equal(result.durationMs,63040)
})

test('TXT 规范化段落并保留未知时间', () => {
  const result = parseTranscript('txt','\ufeff e\u0301 \r\n\r\n 第二段 ')
  assert.equal(result.contentText,'é\n第二段')
  assert.equal(result.durationMs,null)
  assert.deepEqual(result.segments[1],{ index:2,startMs:null,endMs:null,text:'第二段' })
})

test('拒绝非法编码、二进制、超限、空稿、畸形及倒序时间轴', () => {
  for (const body of ['', '\ufeff \n', '\u200b', 'a\0b', Buffer.from([0xff]), '\ud800','a'.repeat(1048577),'a\n'.repeat(20001)])
    assert.throws(() => parseTranscript('txt',body))
  for (const input of [srt.replace('00,012','60,012'), srt.replace('00,012','02,007'),
    srt.replace('02,007 -->','00,001 -->'), srt.replace('-->','->'), srt.replace('\n\n','\n'),
    srt.replace('1\n','bad\n'), srt.replace('结束',''), srt.replace('03,456','03.456')])
    assert.throws(() => parseTranscript('srt',input))
  for (const bad of ['WEBVTT\n\n','00:01.000 --> 00:02.000\nx','WEBVTT\n\n00:01,000 --> 00:02,000\nx'])
    assert.throws(() => parseTranscript('vtt',bad))
  assert.throws(() => parseTranscript('json','{}'))
})
