import { sha256 } from '../contracts/office-identity-v1.mjs'

function invalid() { throw new TypeError('Invalid transcript') }
function timestamp(token,vtt) {
  const match = (vtt ? /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/
    : /^(\d{2,3}):([0-5]\d):([0-5]\d),(\d{3})$/).exec(token)
  if (!match) invalid()
  const [,h='0',m,s,ms] = match
  return ((+h*60 + +m)*60 + +s)*1000 + +ms
}

export function parseTranscript(format,input) {
  if (typeof format !== 'string' || !/^\.?(srt|vtt|txt)$/i.test(format)) invalid()
  format = format.toLowerCase().replace(/^\./,'')
  if (input instanceof Uint8Array) {
    if (input.byteLength > 1048576) invalid()
    input = new TextDecoder('utf-8',{ fatal:true }).decode(input)
  }
  if (typeof input !== 'string' || !input.isWellFormed() || Buffer.byteLength(input)>1048576
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufffd]/.test(input)) invalid()
  const lines = input.normalize('NFC').replace(/^\ufeff/,'').split(/\r\n?|\n/)
  if (lines.length>20000 || lines.some(s => s.length>16384)) invalid()
  const segments = []
  let durationMs = null
  function append(text,startMs=null,endMs=null) {
    if (!text.replace(/[\s\p{Cf}]/gu,'')) invalid()
    segments.push({ index:segments.length+1,startMs,endMs,text })
  }
  if (format === 'txt') {
    for (const line of lines) if (line.trim()) append(line.trim())
  } else {
    const vtt = format === 'vtt'
    const blocks = lines.map(s => s.trim()).join('\n').trim().split(/\n{2,}/)
    if (vtt) {
      const header = blocks.shift()
      if (!/^WEBVTT(?:[ \t][^\n]*)?(?:\n[^\n]+)*$/.test(header) || header.includes('-->')) invalid()
    }
    let previousIndex = 0
    for (const block of blocks) {
      if (vtt && /^NOTE(?:\s|$)/.test(block) && !block.includes('-->')) continue
      const rows = block.split('\n')
      if (!vtt) {
        const index = rows.shift()
        if (!/^\d{1,9}$/.test(index) || +index<=previousIndex) invalid()
        previousIndex = +index
      } else if (!rows[0].includes('-->')) rows.shift()
      const [start,arrow,end,...settings] = (rows.shift() ?? '').split(/[ \t]+/)
      if (arrow!=='-->' || settings.some(s => !vtt || !/^(align|line|position|size|vertical|region):[^\s<>]+$/.test(s))) invalid()
      const startMs = timestamp(start,vtt),endMs = timestamp(end,vtt)
      if (startMs>=endMs || startMs<segments.at(-1)?.startMs || rows.some(s => s.includes('-->'))) invalid()
      const text = rows.join('\n').replace(/<\/?(?:b|u|i|v|c|lang|ruby|rt)(?:[. \t][^<>\n]*)?>/gi,'').trim()
      append(text,startMs,endMs)
      durationMs = Math.max(durationMs ?? 0,endMs)
    }
  }
  if (!segments.length) invalid()
  const contentText = segments.map(s => s.text).join('\n')
  return { format,segments,contentText,durationMs,contentSha256:sha256(contentText) }
}
