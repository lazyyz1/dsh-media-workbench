// 仅用于本机演示。独立条目避免不同标签页同时保存时覆盖另一人的操作。
import { uid } from '../model'
export const activityPrefix = 'xsj-media-action-v1/'
const actions = [
  '补录数据',
  '关联作品',
  '解除关联',
  '安排复查',
  '完成复查',
  '更新投放',
  '生成渠道码',
  '更新客资',
] as const
export type Operation = {
  actor: string
  action: (typeof actions)[number]
  time: string
  title: string
  card?: string
}
export function recordOperation(actor: string, action: Operation['action'], title: string, card?: string) {
  try {
    const row: Operation = { actor, action, time: new Date().toISOString(), title: title.slice(0, 120), card }
    localStorage.setItem(activityPrefix + uid(), JSON.stringify(row))
  } catch {
    /* 记录失败不能打断投手原有操作。 */
  }
}
export function operations() {
  const list: Operation[] = []
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(activityPrefix))) {
      try {
        const r = JSON.parse(localStorage.getItem(key) || 'null')
        if (
          r &&
          actions.includes(r.action) &&
          typeof r.actor === 'string' &&
          typeof r.time === 'string' &&
          typeof r.title === 'string' &&
          (!r.card || typeof r.card === 'string')
        )
          list.push(r)
      } catch {
        continue
      }
    }
  } catch {
    return []
  }
  return list
}
