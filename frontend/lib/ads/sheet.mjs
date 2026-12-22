// Read values only, in memory. Never extract paths, evaluate formulas, or
// follow a workbook's relationships outside the selected file.
const limit=2*1024**2
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)
function ensure(ok,message='请使用无公式、无宏、无外链的标准表格。'){
  if(!ok) throw Error(message)
}
export async function fingerprint(bytes) {
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}
export function delimited(text,separator) {
  const rows=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/)
  ensure(rows.length>1 && rows.length<=501,'请保留表头，每次导入 1 到 500 行。')
  return rows.map((line,i)=>{
    const cells=[]
    let token='',quoted=false
    for(let n=0;n<line.length;n++){
      const c=line[n]
      if(c==='"') {
        if(quoted && line[n+1]==='"'){token+='"';n++;continue}
        ensure(quoted ? n===line.length-1 || line[n+1]===separator : !token,'第 '+(i+1)+' 行的引号不完整。')
        quoted=!quoted
      } else if(c===separator && !quoted){cells.push(token);token=''}
      else token+=c
    }
    ensure(!quoted,'第 '+(i+1)+' 行的引号不完整。')
    cells.push(token)
    return cells
  })
}
export function rowsFrom(matrix) {
  const [fields,...rows]=matrix
  ensure(fields?.length && fields.length<=48 && rows.length>0 && rows.length<=500,'请保留一行表头和 1 到 500 行有效数据。')
  const headers=fields.map(v=>String(v??'').trim())
  ensure(headers.every(Boolean) && new Set(headers).size===headers.length,'表头不可留空或重复。')
  return rows.map((cols,i)=>{
    ensure(cols.length===headers.length,'第 '+(i+2)+' 行的列数和表头不符。')
    return Object.fromEntries(headers.map((name,k)=>{
      const v=String(cols[k]??'').trim()
      ensure(v.length<=256 && !/^[=@+\-]/.test(v.normalize('NFKC')) && !/[\p{Cc}\p{Cf}]/u.test(v),
        '第 '+(i+2)+' 行有公式、控制符或超长内容。')
      return [name,v || null]
    }))
  })
}
function xml(bytes) {
  const text=decode(bytes)
  ensure(!/<!DOCTYPE|<!ENTITY|TargetMode\s*=\s*["']External/i.test(text))
  const doc=new DOMParser().parseFromString(text,'application/xml')
  ensure(!doc.querySelector('parsererror'))
  return doc
}
async function xlsx(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
  const entries=new Map()
  const end=bytes.length-22
  ensure(end>=0 && u32(end)===0x06054b50 && u16(end+10)<=256 && !u16(end+20))
  let offset=u32(end+16),sum=0
  for(let i=0;i<u16(end+10);i++){
    ensure(u32(offset)===0x02014b50 && !(u16(offset+8)&1))
    const method=u16(offset+10),packed=u32(offset+20),size=u32(offset+24),length=u16(offset+28)
    const name=decode(bytes.subarray(offset+46,offset+46+length)),start=u32(offset+42)
    sum+=size
    ensure(sum<=12*limit && size<=Math.max(4096,packed*200),'文件展开后过大，请分批导入。')
    ensure(!entries.has(name) && !/\.{2}|\\|vbaProject|externalLinks|embeddings|macrosheets|\.bin$/i.test(name))
    ensure(u32(start)===0x04034b50 && [0,8].includes(method))
    const first=start+30+u16(start+26)+u16(start+28)
    ensure(first+packed<=end)
    entries.set(name,{size,method,first,packed})
    offset+=46+length+u16(offset+30)+u16(offset+32)
  }
  async function part(name){
    const e=entries.get(name)
    ensure(e && e.size<=2*limit)
    const packed=bytes.subarray(e.first,e.first+e.packed)
    if(!e.method){ensure(e.size===e.packed);return xml(packed)}
    const output=new Uint8Array(e.size)
    let at=0
    for await(const chunk of new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))){
      ensure(at+chunk.length<=e.size)
      output.set(chunk,at);at+=chunk.length
    }
    ensure(at===e.size)
    return xml(output)
  }
  const workbook=await part('xl/workbook.xml')
  const sheet=workbook.querySelector('sheets sheet')
  ensure(sheet && (!sheet.getAttribute('state') || sheet.getAttribute('state')==='visible'))
  const rel=await part('xl/_rels/workbook.xml.rels')
  const target=[...rel.querySelectorAll('Relationship')].find(r=>r.getAttribute('Id')===sheet.getAttribute('r:id'))?.getAttribute('Target')
  ensure(target && /^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target))
  const doc=await part(target.startsWith('/')?target.slice(1):'xl/'+target)
  ensure(!doc.querySelector('f,hyperlink,oleObject,externalReference,mergeCell'))
  const strings=entries.has('xl/sharedStrings.xml') ? [...(await part('xl/sharedStrings.xml')).querySelectorAll('si')].map(n=>n.textContent) : []
  const lines=doc.querySelectorAll('sheetData row')
  ensure(lines.length<=501,'首张表超过 500 行，请拆小后导入。')
  const matrix=[]
  for(const l of lines){
    ensure(l.getAttribute('hidden')!=='1')
    const values=[]
    for(const cell of l.querySelectorAll('c')){
      const col=/^([A-Z]{1,2})\d+$/.exec(cell.getAttribute('r'))?.[1]
      ensure(col)
      const k=[...col].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0)-1
      ensure(k<48 && values[k]===undefined)
      const type=cell.getAttribute('t') || 'n'
      ensure(['n','d','str','inlineStr','s'].includes(type))
      const raw=cell.querySelector('v')?.textContent ?? ''
      const val=type==='inlineStr'?cell.querySelector('is')?.textContent : type==='s'?strings[Number(raw)]:raw
      ensure(typeof val==='string' && !/[\t\r\n]/.test(val))
      const day=type==='n' && ['数据日期','日期','businessDate'].includes(matrix[0]?.[k]) && /^\d{5}$/.test(val)
      if(day)ensure(!['1','true'].includes(workbook.querySelector('workbookPr')?.getAttribute('date1904')),'请把日期转换为年-月-日文本。')
      values[k]=day?new Date((Number(val)-25569)*86400000).toISOString().slice(0,10):val
    }
    if(values.some(Boolean)){
      const width=matrix[0]?.length ?? values.length
      ensure(values.length<=width)
      matrix.push(Array.from({length:width},(_,j)=>values[j]??''))
    }
  }
  rowsFrom(matrix)
  return matrix.map(cells=>cells.join('\t')).join('\n')
}
export async function readSheet(file) {
  ensure(file && file.size<=limit,'文件不能超过 2 MiB，请分批导入。')
  const bytes=new Uint8Array(await file.arrayBuffer())
  const book=/\.xlsx$/i.test(file.name)
  ensure(book || /\.(csv|tsv)$/i.test(file.name),'请选择 CSV、TSV 或 XLSX 文件。')
  let text
  try { text=book ? await xlsx(bytes) : decode(bytes) }
  catch(e) { throw Error(book?'无法读取首张表。请另存为无公式、无宏、无合并单元格的 XLSX 或 UTF-8 CSV。':'请使用 UTF-8 编码。') }
  return {text,hash:await fingerprint(bytes),kind:/\.csv$/i.test(file.name)?'haitun_csv':'haitun_excel'}
}
