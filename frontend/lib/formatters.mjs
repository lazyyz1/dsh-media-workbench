// Staff-facing display formatters (Beijing time UTC+8, yuan currency, friendly labels).
export function fmtTime(input) {
  if (!input) return '—'
  if (typeof input === 'number' && Number.isFinite(input)) {
    const d = new Date(input + 28800000).toISOString()
    return Number(d.slice(5, 7)) + '月' + Number(d.slice(8, 10)) + '日 ' + d.slice(11, 16)
  }
  const s = String(input).trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(s)
  if (m) return Number(m[2]) + '月' + Number(m[3]) + '日 ' + m[4]
  return s.replace('T', ' ')
}

export function fmtAccount(id, db) {
  if (!id) return '未指定账号'
  const hit = db?.accounts?.find(a => a.id === id)
  return hit?.name || id
}

export function fmtBusinessLine(code) {
  return ({ education: '教培', B: 'B 端', C: 'C 端' })[code] || code || ''
}

export function fmtWaitReason(code) {
  const map = {
    WAIT_PROTECTION_WINDOW: '销售日报/备份保护时段，结束后将自动继续处理',
    WAIT_SALES_BUSY: '公司系统繁忙，稍后自动继续处理',
    WAIT_LOW_MEMORY: '服务器内存紧张，稍后自动继续处理',
    WAIT_HIGH_PRESSURE: '服务器负载较高，稍后自动继续处理',
    WAIT_MAX_CONCURRENCY: '当前有其他视频正在转码，排队中',
    WAIT_INSUFFICIENT_DISK: '临时存储空间不足，已暂停新转码，请联系管理员清理',
    WAIT_DISK_STAT_FAILED: '存储状态检查异常，请联系管理员排查',
  }
  return map[code] || ''
}
