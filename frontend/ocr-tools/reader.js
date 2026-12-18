let init
async function unzip(s) {
  const raw = atob(s),
    u = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i)
  const stream = new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
async function start({ wasm, rec, det, dic }) {
  const blob = new Blob([await unzip(wasm)], { type: 'application/wasm' })
  const url = URL.createObjectURL(blob)
  ort.env.wasm.numThreads = 1
  ort.env.wasm.simd = true
  ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': url }
  try {
    return await localPaddle.init({
      ort,
      det: { input: (await unzip(det)).buffer },
      rec: { input: (await unzip(rec)).buffer, decodeDic: new TextDecoder().decode(await unzip(dic)) },
      ortOption: { executionProviders: ['wasm'] },
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
self.onmessage = async ({ data }) => {
  if (data.models) {
    init = start(data.models)
    init.catch(() => {})
    return
  }
  const { id, pixels } = data
  try {
    const o = await init
    const blocks = await o.det(pixels)
    const lines = await o.rec(blocks)
    postMessage({
      id,
      words: lines.map(({ text, mean, box }) => ({
        text,
        score: mean,
        x: (box[0][0] + box[2][0]) / 2,
        y: (box[0][1] + box[2][1]) / 2,
        w: Math.abs(box[2][0] - box[0][0]),
        h: Math.abs(box[2][1] - box[0][1]),
      })),
    })
  } catch (e) {
    postMessage({ id, error: String(e?.message || e) })
  }
}
