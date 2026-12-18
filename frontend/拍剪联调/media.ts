export async function mediaFile(key: string, file?: File | null): Promise<Blob | undefined> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('xsj-idea-review-files-1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('videos')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction('videos', file !== undefined ? 'readwrite' : 'readonly'),
        s = tx.objectStore('videos')
      const r = file === null ? s.delete(key) : file ? s.put(file, key) : s.get(key)
      tx.oncomplete = () => {
        db.close()
        resolve(file || (r.result as Blob | undefined))
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}
export async function clearMedia() {
  // v1 and v4 can reference the same locally attached files.
  if (localStorage.getItem(oldKey) === null) indexedDB.deleteDatabase('xsj-idea-review-files-1')
}

const offlineCache = new Map<string, string>()
export function previewSource(path: string) {
  if (document.documentElement.hasAttribute('data-no-samples') || !/^media\/[123]\.mp4$/.test(path)) return ''
  const found = offlineCache.get(path)
  if (found) return found
  const clip = document.getElementById('local-' + path.slice(6, 7))
  if (!clip?.textContent) return location.protocol === 'file:' ? '' : path
  const parts: BlobPart[] = [],
    encoded = clip.textContent
  for (let i = 0; i < encoded.length; i += 65536) {
    const chunk = atob(encoded.slice(i, i + 65536)),
      bytes = new Uint8Array(chunk.length)
    for (let j = 0; j < bytes.length; j++) bytes[j] = chunk.charCodeAt(j)
    parts.push(bytes)
  }
  const url = URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }))
  offlineCache.set(path, url)
  clip.remove()
  return url
}

import { readDB, oldKey } from './storage'
export async function deleteMedia(key: string) {
  try {
    if (
      !(localStorage.getItem(oldKey) || '').includes(key) &&
      !readDB().cards.some((c) =>
        c.clips.some((v) => v.source === key || v.notes.some((n) => n.frameKey === key)),
      )
    )
      await mediaFile(key, null)
  } catch {
    /* Retain media if the snapshot cannot be verified. */
  }
}
export function cover(path?: string) {
  if (!path || !/^media\/(?:[1-9]|1[0-2]|film[123])\.jpg$/.test(path)) return ''
  const data = document.getElementById('cover-' + path.slice(6, -4))?.textContent
  return data ? 'data:image/jpeg;base64,' + data : location.protocol === 'file:' ? '' : path
}
export function frameThumb(s?: string) {
  return /^data:image\/(jpeg|png|webp);base64,/i.test(s || '') ? s : undefined
}
