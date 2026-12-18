import { useEffect, useSyncExternalStore } from 'react'
export const online =
  location.protocol === 'http:' &&
  location.hostname === '127.0.0.1' &&
  /^\/view\/[0-9a-f]{32}$/.test(location.pathname)
const collection = (d) => (d ? 'demo' : 'real')
const cache = new Map(),
  listeners = new Set(),
  serial = new Map()
let version = 0
function fire() {
  version++
  for (const f of listeners) f()
}
const sub = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const key = (d) => 'xsj-local-lessons-v13/' + collection(d)
function cached(d) {
  const k = collection(d)
  if (!cache.has(k)) {
    let items = []
    if (!online)
      try {
        items = JSON.parse(localStorage.getItem(key(d)) || '[]')
      } catch {}
    cache.set(k, { items, state: online ? 'loading' : 'offline' })
  }
  return cache.get(k)
}
export const lessons = (d) => cached(d).items
async function request(d, data) {
  const res = await fetch(location.pathname + '/knowledge/' + collection(d), {
    headers: { 'X-Media-App': 'studio', 'Content-Type': 'application/json' },
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(7000),
  }).catch(() => {
    throw Error('本机知识库连接失败，请检查服务后重试。')
  })
  const json = await res.json()
  if (!res.ok) throw Error(json.error || '入库失败，请重试。')
  return json
}
export async function refresh(d) {
  if (!online) return
  const k = collection(d),
    ticket = (serial.get(k) || 0) + 1
  serial.set(k, ticket)
  try {
    const { items } = await request(d)
    if (serial.get(k) !== ticket) return
    cache.set(k, { items, state: 'ready' })
  } catch {
    if (serial.get(k) === ticket) cache.set(k, { ...cached(d), state: 'error' })
  }
  fire()
}
export function useLibrary(d) {
  useSyncExternalStore(sub, () => version)
  useEffect(() => {
    const sync = () => refresh(d)
    sync()
    window.addEventListener('focus', sync)
    return () => window.removeEventListener('focus', sync)
  }, [d])
  return cached(d)
}
export async function saveLesson(data) {
  const d = data.demo,
    k = collection(d)
  const current = lessons(d).find((x) => x.key === data.key)
  const entry = { ...data, revision: data.revision ?? current?.revision ?? 0 }
  const item = online
    ? await request(d, entry)
    : { ...entry, revision: entry.revision + 1, created: new Date().toISOString() }
  const items = [item, ...lessons(d).filter((t) => t.key !== item.key)]
  if (!online) localStorage.setItem(key(d), JSON.stringify(items))
  serial.set(k, (serial.get(k) || 0) + 1)
  cache.set(k, { items, state: online ? 'ready' : 'offline' })
  fire()
  return item
}
