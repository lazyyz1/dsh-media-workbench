const valid=/^[A-Z0-9][A-Z0-9_-]{0,79}$/
export const unavailable='该作品不可访问或已失效'
export function pointer(hash) {
  if (!hash) return undefined
  const id=hash.slice(7)
  return hash.startsWith('#video=') && valid.test(id) ? id : null
}
export function matchVideo(rows,id) {
  if (id===undefined) return rows[0]?.videoId
  return id && valid.test(id) && rows.some(v=>v.videoId===id) ? id : null
}
export const videoLink=(id,path='/media/studio')=>valid.test(id) ? path+'#video='+id : null
