import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'
import { haitunColumn,parseHaitun } from '../../shared/parsers/haitun.mjs'
import { check,date,ids,integer,parse,shape } from './workflow.mjs'

export const activity = ['totalPlays','paidPlays','organicPlays','play3sCount','playCompleteCount','clickUsers',
  'clickTimes','platformAddUsers','platformAddTimes']
export const funds = ['budgetFen','cashSpendFen','wechatBeansFen','wechatBeansQty','emptySpendFen','revenueFen']
const identity = ['platform','accountId','planId','videoId','attributionLevel','businessDate','windowKind','windowStart','windowEnd']
const optional = ['creativeId','projectId','businessLine','sourceAssetId','sourceFingerprint','direction','spendFen',...activity,...funds]
const aliases = new Map([['计划ID','planId'],['计划编号','planId'],['计划id','planId'],['账号ID','accountId'],
  ['投放号ID','accountId'],['创意ID','creativeId'],['微信豆数量','wechatBeansQty'],['自然播放','organicPlays']])
const mapping = { cashFen:'cashSpendFen',beansFen:'wechatBeansFen',idleSpendFen:'emptySpendFen',
  clickPeople:'clickUsers',clickCount:'clickTimes',addPeople:'platformAddUsers',addCount:'platformAddTimes' }

function safeCell(value) {
  if (typeof value!=='string') return
  const s = value.normalize('NFKC')
  check(value.length<=256 && value.isWellFormed() && !/[\p{Cf}\p{Cc}]/u.test(s) && !/^\s*[=+@-]/.test(s),'UNSAFE_CELL')
}

// One record per physical line. Quoted commas and doubled quotes are supported,
// embedded newlines and malformed quoting are rejected, never silently repaired.
function csvRows(csv) {
  check(typeof csv==='string' && csv.length<=1048576)
  const lines = csv.replace(/^\ufeff/,'').replace(/\r?\n$/,'').split(/\r?\n/)
  check(lines.length>=2 && lines.length<=501)
  function cells(line) {
    const values = []
    const token = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y
    let pos = 0
    do {
      token.lastIndex = pos
      const match = token.exec(line)
      check(match && values.length<48,'INVALID_CSV')
      const value = match[1]===undefined ? match[2] : match[1].replaceAll('""','"')
      safeCell(value)
      values.push(value)
      pos = token.lastIndex
      if (!match[0].endsWith(',')) break
    } while (pos<=line.length)
    return values
  }
  const headers = cells(lines.shift())
  check(headers.every(Boolean) && new Set(headers).size===headers.length)
  return lines.map(line => {
    const row = cells(line)
    check(row.length===headers.length,'INVALID_CSV')
    return Object.fromEntries(headers.map((name,i) => [name,row[i]==='' ? null : row[i]]))
  })
}

function normalize(row,kind) {
  check(row && Object.getPrototypeOf(row)===Object.prototype && Object.keys(row).length<=48)
  const data = {}
  for (const [column,input] of Object.entries(row)) {
    safeCell(column)
    safeCell(input)
    check(input===null || ['number','string'].includes(typeof input))
    const label = haitunColumn(column)
    let key = aliases.get(column) ?? column,value = input
    if (label) {
      key = mapping[label] ?? label
      value = parse(() => parseHaitun({ [column]:input })[label],'INVALID_METRIC')
      check(input===null || value!==null)
    }
    check((identity.includes(key) || optional.includes(key)) && !Object.hasOwn(data,key),'INVALID_COLUMN')
    if ([...activity,...funds,'spendFen','windowStart','windowEnd'].includes(key) && value!==null) {
      if (typeof value==='string' && /^\d+$/.test(value)) value = Number(value)
      integer(value)
    }
    data[key] = value
  }
  shape(data,identity,optional)
  const { platform,accountId,planId,videoId,creativeId=null,sourceAssetId=null,attributionLevel,
    windowKind,windowStart,windowEnd,projectId,businessLine } = data
  const mixed = attributionLevel==='mixed_unattributed'
  check(mixed || attributionLevel==='exact_video')
  if (mixed) {
    check(videoId===null && creativeId===null && sourceAssetId===null)
    ids(projectId,businessLine)
  } else {
    ids(videoId)
    check(projectId===undefined && businessLine===undefined)
  }
  for (const id of [platform,accountId,planId,creativeId,sourceAssetId].filter(id => id!==null)) {
    ids(id)
    check(!/^\d+(?:\.\d+)?e[+-]?\d+$/i.test(id) && !/^1[3-9]\d{9}$/.test(id),'INVALID_ID')
  }
  ids(platform,accountId,planId)
  check(['daily','cumulative'].includes(windowKind) && integer(windowStart)<integer(windowEnd)
    && windowEnd<=8640000000000000)
  date(data.businessDate)
  const metrics = Object.fromEntries([...activity,...funds].map(k => [k,data[k] ?? null]))
  const funded = funds.some(k => metrics[k]!==null)
  check(funded || activity.some(k => metrics[k]!==null),'EMPTY_METRICS')
  const direction = data.direction===undefined ? 'debit' : data.direction
  check(['debit','credit','adjustment'].includes(direction) && (funded || data.direction===undefined))
  if (data.spendFen!=null) {
    const { cashSpendFen:cash,wechatBeansFen:beans } = metrics
    check(cash!==null && beans!==null && cash+beans===data.spendFen,'UNRECONCILED_SPEND')
  }
  const source = { platform,accountId,planId,creativeId,videoId,sourceAssetId,attributionLevel,projectId,businessLine,
    windowKind,windowStart,windowEnd,businessDate:data.businessDate,sourceKind:kind,direction,metrics,funded }
  const fingerprint = data.sourceFingerprint ?? sha256(JSON.stringify(source))
  check(typeof fingerprint==='string' && /^[\da-f]{64}$/i.test(fingerprint))
  return { ...source,fingerprint:fingerprint.toLowerCase() }
}

function validateIntake(value,kind) {
  shape(value,['mode'],['sourceRef','fileSha256','evidence'])
  check(['published','historical'].includes(value.mode),'INVALID_REPORT_MODE')
  if (value.mode==='historical' || value.sourceRef!==undefined)
    check(typeof value.sourceRef==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value.sourceRef) &&
      !/1[3-9]\d{9}/.test(value.sourceRef),'SOURCE_REQUIRED')
  if (value.fileSha256!==undefined)
    check(typeof value.fileSha256==='string' && /^[a-f0-9]{64}$/.test(value.fileSha256),'INVALID_SOURCE_HASH')
  if (value.evidence!==undefined)
    check(value.evidence==='local_image' && value.fileSha256 && kind==='manual_verified','INVALID_EVIDENCE')
  return {mode:value.mode,...value.sourceRef && {sourceRefHash:sha256(value.sourceRef)},
    ...value.fileSha256 && {fileSha256:value.fileSha256},...value.evidence && {evidence:value.evidence}}
}
export function prepareImport(body) {
  shape(body,['sourceKind'],['rows','csv','intake'])
  const { sourceKind,rows,csv } = body
  check(['haitun_excel','haitun_csv','vlm_screenshot','manual_verified'].includes(sourceKind))
  check((rows===undefined)!==(csv===undefined) && (csv===undefined || sourceKind==='haitun_csv'))
  const input = rows ?? csvRows(csv)
  check(Array.isArray(input) && input.length>0 && input.length<=500)
  const intake=body.intake===undefined ? null : validateIntake(body.intake,sourceKind)
  if(intake?.evidence) check(input.length===1,'INVALID_EVIDENCE')
  const plans = new Map()
  return input.map(row => {
    const r = normalize(row,sourceKind)
    if(intake) {
      if(sourceKind==='vlm_screenshot') check(r.sourceAssetId,'INVALID_EVIDENCE')
      if(intake.evidence) check(!r.sourceAssetId && r.videoId,'INVALID_EVIDENCE')
      if (r.windowKind==='daily') {
        const start=Date.parse(r.businessDate+'T00:00:00+08:00')
        check(r.windowStart===start && r.windowEnd===start+86400000,'INVALID_REPORT_DAY')
      }
      r.intake=intake
    }
    const key = JSON.stringify([r.platform,r.accountId,r.planId])
    check(!plans.has(key) || plans.get(key)===r.attributionLevel,'MIXED_ATTRIBUTION')
    plans.set(key,r.attributionLevel)
    return r
  })
}
