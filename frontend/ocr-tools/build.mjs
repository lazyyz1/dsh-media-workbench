import { buildSync } from 'esbuild'
import { readFileSync as read, writeFileSync as write } from 'node:fs'
import { gzipSync } from 'node:zlib'
// The runtime, WASM and both model weights are bundled locally. Only load on first OCR request.
const root = 'ocr-tools/node_modules/',
  ort = root + 'onnxruntime-web/dist/',
  model = root + '@gutenye/ocr-models/assets/'
const ocr = buildSync({
  entryPoints: [root + 'esearch-ocr/dist/esearch-ocr.js'],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'localPaddle',
  minify: true,
}).outputFiles[0].text
const b64 = (path) => gzipSync(read(path), { level: 4 }).toString('base64')
const bin = {
  det: b64(model + 'ch_PP-OCRv4_det_infer.onnx'),
  rec: b64(model + 'ch_PP-OCRv4_rec_infer.onnx'),
  dic: b64(model + 'ppocr_keys_v1.txt'),
  wasm: b64(ort + 'ort-wasm-simd.wasm'),
}
const worker =
  read(ort + 'ort.wasm.min.js', 'utf8').replace(/\/\/# sourceMappingURL=.*/g, '') +
  '\n;' +
  ocr +
  '\n;' +
  read('ocr-tools/reader.js', 'utf8')
const code =
  '(()=>{const source=' +
  JSON.stringify(worker) +
  ', models=' +
  JSON.stringify(bin) +
  ';\n' +
  read('ocr-tools/host.js', 'utf8') +
  '})();'
import {mkdirSync} from 'node:fs'
mkdirSync('dist/assets',{recursive:true})
write('dist/assets/screen-reader.js', code)
