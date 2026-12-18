import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'

export class DossierRenderError extends Error {
  name = 'DossierRenderError'
}
export function requirePng(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24 || bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a'
    || bytes.toString('ascii',12,16) !== 'IHDR' || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20))
    throw new DossierRenderError('Missing or invalid PNG')
  return bytes
}
function browsers() {
  if (process.platform !== 'win32') return []
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
  return ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
    .flatMap(path => roots.map(root => join(root,path))).filter(existsSync)
}
export async function rasterizeSvgToPng(svg, { width = 1600, height = 920, execFileImpl = promisify(execFile),
  tempRoot = tmpdir() } = {}) {
  if (![width,height].every(n => Number.isInteger(n) && n > 0 && n <= 4096)
    || !/^<svg\b/.test(svg) || /<\s*(?:script|foreignObject|image|style|iframe|!|\?)|\bon\w+\s*=|href\s*=|url\s*\(/i.test(svg))
    throw new DossierRenderError('Invalid SVG')
  let dir
  try {
    dir = mkdtempSync(join(tempRoot, 'media-chart-'))
    const input = join(dir, 'chart.svg')
    const html = join(dir, 'chart.html')
    writeFileSync(input, svg)
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden}svg{display:block;width:100vw;height:100vh}</style>${svg}`)
    const commands = ['rsvg-convert','resvg',...browsers()]
    for (const [i, command] of commands.entries()) {
      const output = join(dir, 'chart-' + i + '.png')
      const args = i === 0 ? ['-w',String(width),'-h',String(height),'-o',output,input]
        : i === 1 ? ['--width',String(width),'--height',String(height),input,output]
        : ['--headless=new','--disable-gpu','--hide-scrollbars','--force-device-scale-factor=1',
          '--disable-background-networking','--disable-component-update','--no-first-run','--no-default-browser-check',
          '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir=' + join(dir,'profile-' + i),
          '--screenshot=' + output,`--window-size=${width},${height}`,pathToFileURL(html).href]
      try {
        await execFileImpl(command, args, { windowsHide: true, timeout: 20000 })
        const png = requirePng(readFileSync(output))
        if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height)
          throw new DossierRenderError('Unexpected PNG dimensions')
        return png
      } catch (error) {
        if (i === commands.length - 1) throw new DossierRenderError('PNG rendering failed with all available renderers')
      }
    }
  } catch (error) {
    if (error instanceof DossierRenderError) throw error
    throw new DossierRenderError('Cannot prepare PNG rendering')
  } finally {
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }) }
      catch { throw new DossierRenderError('Cannot clean temporary chart directory') }
    }
  }
}
