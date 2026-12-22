const root = '/media/api/v1'
const idSeg = '[A-Za-z0-9][A-Za-z0-9_-]{0,127}'
const textLimits = [
  [new RegExp('^/(?:videos/' + idSeg + '/cuts/' + idSeg + '/transcript|imports/ad-candidates)$'), 2 * 1024 * 1024],
  [/^\/handoffs\/batch$/, 512 * 1024],
  [new RegExp('^/(?:videos/' + idSeg + '/manuscripts|remakes/' + idSeg + '/spawn)$'), 256 * 1024],
]
const bodyLimit = (method,path) => method==='POST' ? textLimits.find(([re])=>re.test(path))?.[1] ?? 16384 : 16384
const tips = {
  401:'登录已失效，正在返回办公登录。',
  403:'权限不足或已撤权，请刷新并核对授权。',
  409:'版本或状态已变化，请刷新数据并重新确认。终审前请重审当前版本。',
  413:'超过网关单次请求上限，请缩小文件或分批导入。',
  429:'操作过于频繁，请稍后重试。',
  503:'服务暂不可用，请先刷新核对结果，再重试。',
  EDITOR_CONFLICT:'同一剪辑的时段冲突，请刷新排期并重新选择。',
  SNAPSHOT_CONFLICT:'SNAPSHOT_CONFLICT · 数据冲突，已停账。请核对基线、累计值和时间窗口。',
  BRIEF_STALE:'BRIEF_STALE · 母片或稿件已变更，旧批准已失效，请重新预览和审批。',
  FEISHU_DISABLED:'飞书只读同步尚未启用，请联系管理员。',
  MERGE_UNCONFIRMED:'合并结果未知，请回读会话并人工核对，勿重复上传。',
  INVALID_SHARE:'仅支持百度网盘个人版或阿里云盘的单条 HTTPS 分享链接。请核对完整提取码，百度码为 4 位。已登记的旧链请联系原拍摄人补交。',
  BODY_TOO_LARGE:'本行超过 16 KiB，请缩短分享内容。',
  HTTPS_REQUIRED:'请从百度网盘/阿里云盘重新复制 https:// 分享链接。',
  INVALID_MANUSCRIPT:'每次只能提交一篇稿件，请按作品拆分后再提交。',
  STALE_HANDOFF:'交接已换版，请刷新后重新确认。',
  VERSION_CONFLICT:'版本已变化，请刷新数据并重新确认。',
  FORBIDDEN:'无权操作该作品，请核对派工。',
  ACCESS_CONSUMED:'本次领取已使用，请重新确认后再领取。',
  CREDENTIAL_UNAVAILABLE:'凭据服务不可用，请联系管理员并刷新核对。',
  IDEMPOTENCY_CONFLICT:'提交内容已变化，请刷新后再确认。',
  INVALID_TRANSCRIPT:'请核对文字稿格式和时间轴。',
  SENSITIVE_TEXT:'内容含敏感信息，请移除后提交。',
  MANUSCRIPT_REQUIRED:'请先在排期页提交一版稿件。'
}
export const errorTip = (code,status)=>Object.hasOwn(tips,code) ? tips[code] :
  tips[status] ?? '操作未完成，请核对输入并刷新确认。'
export function createClient({fetcher=globalThis.fetch,meta=globalThis.document?.querySelector('meta[name="csrf-token"]'),
  redirect=()=>location.assign('/office-login?next='+encodeURIComponent(location.pathname))}={}) {
  let csrf = meta?.content,sequence=0,applied=0
  return async function request(path,{method='GET',body,key,signal}={}) {
    if (!/^\/[a-zA-Z0-9][\w./:-]*(?:\?destinationId=\w+)?$/.test(path) || path.includes('..')) throw Error('请求路径无效')
    signal?.throwIfAborted()
    const round = ++sequence
    const write = method!=='GET'
    const headers = {}
    if (write) {
      if (!csrf) throw Error('会话凭证缺失，请刷新页面。')
      headers['X-CSRF-Token'] = csrf
      headers['Idempotency-Key'] = key ?? crypto.randomUUID()
      headers['Content-Type'] = method==='PUT' ? 'application/octet-stream' : 'application/json'
      if (method!=='PUT') {
        body = JSON.stringify(body ?? {})
        if (new TextEncoder().encode(body).length>bodyLimit(method,path)) throw Object.assign(Error(tips[413]),{status:413})
      }
    }
    let response
    try {
      response = await fetcher(root+path,{method,headers,body,signal,credentials:'same-origin',mode:'same-origin',
        cache:'no-store',redirect:'error'})
    } catch (error) {
      if (signal?.aborted) throw error
      throw Object.assign(Error('网络中断，请恢复连接后刷新核对，再重试。'),{status:0})
    }
    const data = await response.json().catch(()=>null)
    signal?.throwIfAborted()
    const token = response.headers.get('X-CSRF-Token')
    if (token && round>applied) {
      applied = round
      csrf = token
      if (meta) meta.content = token
    }
    if (response.status===401) redirect()
    if (write && response.ok && !data) throw Object.assign(Error('提交状态未知，请刷新核对。'),{status:0})
    if (!response.ok || !data) {
      const code = data?.error
      const message = errorTip(code,response.status)
      throw Object.assign(Error(message),{status:response.status,code})
    }
    return data
  }
}

export function singleFlight() {
  let busy = false
  return async run => {
    if (busy) return
    busy = true
    try { return await run() } finally { busy = false }
  }
}
