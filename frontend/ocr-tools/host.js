let reader = null,
  counter = 0
const pending = new Map()
function dispose() {
  if (reader) reader.terminate()
  reader = null
  for (const r of pending.values()) {
    clearTimeout(r.timeout)
    r.fail(new Error('识别已中断，可以重试或粘贴文字'))
  }
  pending.clear()
}
window.xsjReader = {
  dispose,
  read(pixels) {
    if (!reader) {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      reader = new Worker(url)
      reader.onerror = () => {
        URL.revokeObjectURL(url)
        dispose()
      }
      reader.onmessage = ({ data }) => {
        URL.revokeObjectURL(url)
        const r = pending.get(data.id)
        if (!r) return
        pending.delete(data.id)
        clearTimeout(r.timeout)
        if (data.error) r.fail(new Error(data.error))
        else r.resolve(data.words)
      }
      reader.postMessage({ models })
    }
    return new Promise((resolve, fail) => {
      const id = ++counter
      pending.set(id, { resolve, fail, timeout: setTimeout(dispose, 120000) })
      reader.postMessage({ id, pixels }, [pixels.data.buffer])
    })
  },
}
