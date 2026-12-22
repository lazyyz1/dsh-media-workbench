import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, rm, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { audit } from '../server/auth/session-service.mjs'
import { assertStorageAdapter, MiB, objectVersion } from '../server/storage/storage-contract.mjs'
import { workspaceLimits } from './scheduler.mjs'

export const proxyRecipe = 'proxy-720p-h264-aac-v1'
const run = promisify(execFile)
const defaults = { maxDimension:4096,maxPixels:4096*2160,maxTracks:4,maxDurationSec:3600,
  maxInputBytes:10000*16*MiB,maxOutputBytes:workspaceLimits.proxyBytes,threads:2,timeoutMs:workspaceLimits.timeoutMs }
function validate(ok,code='MEDIA_INVALID') {
  if (!ok) throw new Error(code)
}
function limits(opts) {
  const config = { ...defaults,...opts }
  for (const [key,cap] of Object.entries(defaults)) {
    validate(Number.isSafeInteger(config[key]) && config[key]>0 && config[key]<=cap,'INVALID_LIMIT')
  }
  return config
}

async function execute(probe,args,opts) {
  const { threads,timeoutMs,maxPixels,maxTracks,ffmpegBin='ffmpeg',ffprobeBin='ffprobe',signal,workDir } = limits(opts)
  const common = ['-v','error','-protocol_whitelist','file','-threads',String(threads),
    '-max_pixels',String(maxPixels),'-max_streams',String(maxTracks)]
  const flags = probe ? [] : ['-nostdin','-n','-xerror','-filter_threads',String(threads)]
  // The child needs no deployment credentials and never interprets a shell command.
  const env = { PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:workDir,TMP:workDir,TMPDIR:workDir }
  try {
    const { stdout,stderr } = await run(probe ? ffprobeBin : ffmpegBin,[...flags,...common,...args],{
      env,cwd:workDir,windowsHide:true,timeout:timeoutMs,signal,killSignal:'SIGKILL',maxBuffer:2*MiB,
    })
    validate(!stderr.trim())
    return stdout
  } catch { throw new Error(probe ? 'PROBE_FAILED' : 'FFMPEG_FAILED') }
}

function localPath(path) {
  const file = resolve(path)
  validate(!/^(?:\\\\|\/\/)/.test(file),'INVALID_PATH')
  return file
}
async function fileSize(path,cap) {
  const info = await lstat(localPath(path))
  validate(info.isFile() && info.size>0 && info.size<=cap,'FILE_SIZE_LIMIT')
  return info.size
}
async function digest(path,signal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path,{ signal })) hash.update(chunk)
  return hash.digest('hex')
}
const demuxers = ['-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm']
export async function probeMedia(filePath,opts={}) {
  const config = limits(opts)
  const sizeBytes = await fileSize(filePath,config.maxInputBytes)
  const raw = await execute(true,[...demuxers,'-show_format','-show_streams','-of','json',localPath(filePath)],opts)
  const { format,streams } = JSON.parse(raw)
  validate(streams?.length && streams.length<=config.maxTracks && Number(format.size)===sizeBytes)
  const videos = streams.filter(s => s.codec_type==='video')
  const audios = streams.filter(s => s.codec_type==='audio')
  const video = videos[0],audio = audios[0]
  const angle = Number(video?.side_data_list?.find(s => s.rotation!==undefined)?.rotation ?? video?.tags?.rotate ?? 0)
  const rotationDeg = (angle%360+360)%360
  validate([0,90,180,270].includes(rotationDeg))
  const durationMs = Math.round(Number(format.duration)*1000)
  validate(durationMs>0 && durationMs<=config.maxDurationSec*1000,'DURATION_LIMIT')
  for (const s of videos) {
    validate(!s.disposition?.attached_pic && s.width>0 && s.height>0 && s.width<=config.maxDimension &&
      s.height<=config.maxDimension && s.width*s.height<=config.maxPixels,'RESOLUTION_LIMIT')
  }
  for (const s of audios) validate(s.channels>0 && s.channels<=8 && Number(s.sample_rate)<=192000)
  return { sizeBytes,durationMs,rotationDeg,width:video?.width,height:video?.height,trackCount:streams.length,
    videoCount:videos.length,audioCount:audios.length,videoFrames:Number(video?.nb_frames),videoCodec:video?.codec_name,audioCodec:audio?.codec_name,
    pixelFormat:video?.pix_fmt,audioBitrate:Number(audio?.bit_rate),videoDurationMs:Math.round(Number(video?.duration)*1000),
    audioDurationMs:Math.round(Number(audio?.duration)*1000) }
}

async function decode(file,opts,audioOnly=false) {
  await execute(false,[...demuxers,'-i',localPath(file),...audioOnly ? [] : ['-map','0:v:0'],
    '-map','0:a:0','-f','null','-'],opts)
}
function av(info) {
  validate(info.videoCount===1 && info.audioCount===1 && info.videoCodec && info.audioCodec,'MISSING_AV')
  for (const duration of [info.videoDurationMs,info.audioDurationMs]) {
    validate(Number.isFinite(duration) && duration>0 && Math.abs(duration-info.durationMs)<=500,'AV_DURATION_MISMATCH')
  }
  return info
}
export async function validateSourceVideo(filePath,opts={}) {
  const info = av(await probeMedia(filePath,opts))
  await decode(filePath,opts)
  return { ...info,sha256:await digest(filePath,opts.signal) }
}

// Read only top-level box headers. Never mistake payload bytes for a moov box.
export async function inspectMp4Atoms(filePath) {
  const fd = await open(filePath,'r')
  try {
    const { size } = await fd.stat()
    const header = Buffer.alloc(16)
    const boxes = []
    let offset = 0
    while (offset<size) {
      validate(boxes.length<4096)
      const { bytesRead } = await fd.read(header,0,16,offset)
      validate(bytesRead>=8)
      let bytes = header.readUInt32BE(0)
      const extended = bytes===1
      if (extended) {
        validate(bytesRead===16)
        bytes = Number(header.readBigUInt64BE(8))
      } else if (!bytes) bytes = size-offset
      validate(Number.isSafeInteger(bytes) && bytes>=(extended ? 16 : 8) && bytes<=size-offset,'INVALID_ATOM')
      boxes.push({ type:header.toString('ascii',4,8),offset,bytes })
      offset+=bytes
    }
    const moov = boxes.find(b => b.type==='moov')?.offset
    const mdat = boxes.find(b => b.type==='mdat')?.offset
    validate(moov<mdat && boxes.filter(b => b.type==='moov').length===1,'FASTSTART_REQUIRED')
    return { moov,mdat }
  } finally { await fd.close() }
}

async function output(input,outputPath,flags,cap,opts) {
  const file = localPath(outputPath)
  const config = limits(opts)
  await execute(false,[...demuxers,'-i',localPath(input),'-map_metadata','-1','-map_chapters','-1',
    ...flags,'-threads',String(config.threads),'-fs',String(cap),file],opts)
  await fileSize(file,cap)
  return file
}

export async function transcodeProxy720p(inputPath,outputPath,opts={}) {
  return encodeProxy(inputPath,outputPath,av(await probeMedia(inputPath,opts)),opts)
}

// The first output has no size/time cutoff and drains BOTH decoders to EOF.
// Progress reports the witness video count. The capped MP4 must contain every frame.
async function encodeProxy(inputPath,outputPath,src,opts) {
  const rotated = src.rotationDeg%180===90
  const portrait = rotated ? src.width>src.height : src.height>src.width
  const scale = portrait ? '720:-2' : '-2:720'
  validate(Math.max(src.width,src.height)*720<=Math.min(src.width,src.height)*2048,'UNSUPPORTED_ASPECT')
  const path = localPath(outputPath)
  const { threads,maxOutputBytes } = limits(opts)
  const map = ['-map','0:v:0','-map','0:a:0','-fps_mode:v','passthrough']
  // Measure the decoded source on the existing null-output path. The proxy
  // output keeps its original filters and timestamps, with no second source pass.
  const measure=opts.dossierFrames && opts.workDir ? [
    '-vf','scale=160:-2,scdet=threshold=10,metadata=mode=print:key=lavfi.scd.time:file=scenes.txt',
    '-af','silencedetect=noise=-45dB:d=0.35,ametadata=mode=print:key=lavfi.silence_start:file=quiet-in.txt,'+
      'ametadata=mode=print:key=lavfi.silence_end:file=quiet-out.txt,ebur128=metadata=1:peak=true,'+
      'ametadata=mode=print:key=lavfi.r128.I:file=loudness.txt,ametadata=mode=print:key=lavfi.r128.true_peak:file=peak.txt'
  ]:[]
  const log = await execute(false,['-nostats','-stats_period','30','-progress','pipe:1','-abort_on','empty_output_stream',
    ...demuxers,'-i',localPath(inputPath),...map,...measure,'-f','null','-',
    ...map,'-map_metadata','-1','-map_chapters','-1','-enc_time_base:v','demux','-vf',`scale=${scale},setsar=1`,
    '-c:v','libx264','-preset','veryfast','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k',
    '-movflags','+faststart','-f','mp4','-threads',String(threads),'-fs',String(maxOutputBytes),path],opts)
  const frames = Number([...log.matchAll(/^frame=\s*(\d+)/gm)].at(-1)?.[1])
  validate(log.trimEnd().endsWith('progress=end') && frames>0 &&
    await fileSize(path,maxOutputBytes)<maxOutputBytes,'INCOMPLETE_TRANSCODE')
  const atoms = await inspectMp4Atoms(path)
  const info = av(await probeMedia(path,opts))
  validate(info.videoCodec==='h264' && info.audioCodec==='aac' && info.pixelFormat==='yuv420p' &&
    info.videoFrames===frames && Math.abs(info.audioDurationMs-src.audioDurationMs)<=250 &&
    Math.abs(info.videoDurationMs-src.videoDurationMs)<=250 && info.trackCount===2 && info.rotationDeg===0 && (portrait ? info.width : info.height)===720 &&
    (info.height>info.width)===portrait && Math.abs(info.durationMs-src.durationMs)<=250,'PROXY_INVALID')
  await decode(path,opts)
  return { ...info,atoms,recipe:proxyRecipe,sha256:await digest(path,opts.signal) }
}

async function readMeasurements(source,dir) {
  async function values(name) {
    const path=join(dir,name+'.txt')
    validate((await lstat(path)).size<=8*MiB,'MEASUREMENT_OVERFLOW')
    const text=await readFile(path,'utf8')
    return text.split(/\r?\n/).filter(line=>line.startsWith('lavfi.')).map(line=>Number(line.split('=')[1])).filter(Number.isFinite)
  }
  const [cuts,starts,ends,loudness,peaks]=await Promise.all(['scenes','quiet-in','quiet-out','loudness','peak'].map(values))
  const seconds=source.audioDurationMs/1000
  const silence=starts.reduce((sum,n,i)=>sum+Math.max(0,Math.min(ends[i]??seconds,seconds)-Math.max(0,n)),0)
  const round=n=>Math.round(n*100)/100
  const peak=peaks.at(-1)
  return {fps:source.videoFrames>0 && source.videoDurationMs>0?round(source.videoFrames*1000/source.videoDurationMs):null,
    lufs:peak>0 && loudness.at(-1)>-70?round(loudness.at(-1)):null,
    peakDb:peak>0?round(20*Math.log10(peak)):null,cuts:cuts.length,silenceSec:round(Math.min(seconds,silence))}
}

export async function extractAudio64k(inputPath,outputPath,opts={}) {
  const src = av(await probeMedia(inputPath,opts))
  const path = await output(inputPath,outputPath,['-map','0:a:0','-vn','-c:a','aac','-b:a','64k','-ac','1',
    '-f','ipod'],Math.min(workspaceLimits.audioBytes,limits(opts).maxOutputBytes),opts)
  const info = await probeMedia(path,opts)
  validate(info.audioCodec==='aac' && info.audioCount===1 && info.trackCount===1 &&
    Math.abs(info.durationMs-src.durationMs)<=250,'AUDIO_INVALID')
  await decode(path,opts,true)
  return { ...info,sha256:await digest(path,opts.signal) }
}

export async function extractKeyframes(inputPath,outDir,timestampsSec,opts={}) {
  const source = av(await probeMedia(inputPath,opts))
  validate(Array.isArray(timestampsSec) && timestampsSec.length>0 && timestampsSec.length<=workspaceLimits.frameCount &&
    timestampsSec.every(t => Number.isFinite(t) && t>=0 && t*1000<source.durationMs),'INVALID_TIMESTAMPS')
  await mkdir(localPath(outDir),{ recursive:true })
  const frames = []
  for (const timestampSec of timestampsSec) {
    await opts.checkpoint?.()
    const file = join(outDir,`frame-${frames.length}.jpg`)
    const path = await output(inputPath,file,['-ss',String(timestampSec),'-map','0:v:0','-frames:v','1',
      '-c:v','mjpeg','-q:v','3','-f','image2','-update','1'],Math.min(workspaceLimits.frameBytes,limits(opts).maxOutputBytes),opts)
    const fd = await open(path,'r')
    try {
      const { size:sizeBytes } = await fd.stat()
      const bytes = Buffer.alloc(5)
      await fd.read(bytes,0,3,0)
      await fd.read(bytes,3,2,sizeBytes-2)
      validate(bytes.toString('hex')==='ffd8ffffd9','INVALID_JPEG')
      frames.push({ path,timestampSec,sizeBytes,sha256:await digest(path,opts.signal) })
    } finally { await fd.close() }
  }
  return frames
}

async function readObject(storage,ref,checkpoint,signal,consume) {
  const head = await storage.headObject({ ...ref,signal })
  validate(head.objectVersionId===ref.objectVersionId && head.sizeBytes===ref.sizeBytes,'OBJECT_CHANGED')
  for (let start=0; start<head.sizeBytes; start+=8*MiB) {
    signal.throwIfAborted()
    await checkpoint()
    const end = Math.min(start+8*MiB,head.sizeBytes)-1
    const chunk = await storage.getObjectRange({ ...ref,range:`bytes=${start}-${end}`,signal })
    validate(chunk.status===206 && chunk.objectVersionId===ref.objectVersionId && chunk.body.length===end-start+1 &&
      chunk.contentRange===`bytes ${start}-${end}/${head.sizeBytes}`,'OBJECT_CHANGED')
    await consume(chunk.body)
  }
}

function insertAsset(db,job,input,asset,now) {
  const { info } = asset
  db.prepare(`INSERT INTO media_assets(tenant_id,asset_id,video_id,cut_version_id,asset_kind,bucket,region,object_key,
    object_version_id,sha256,size_bytes,duration_ms,width,height,rotation_deg,derivation_recipe_version,derived_from_asset_id,
    lifecycle_status,retention_locked,verified_at,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'verified',0,?,?)`)
    .run(job.tenant_id,asset.id,job.video_id,input.cutVersionId,asset.kind,input.bucket,input.region,asset.objectKey,
      asset.objectVersionId,info.sha256,info.sizeBytes,info.durationMs ?? null,info.width ?? null,info.height ?? null,
      info.rotationDeg ?? null,asset.recipe ?? null,asset.parent ?? null,now,now)
}

export async function framePng(bytes,{ workRoot,signal,ffmpegBin }) {
  const workDir = await mkdtemp(join(localPath(workRoot),'frame-'))
  try {
    const file = join(workDir,'frame.jpg')
    const out = join(workDir,'frame.png')
    await writeFile(file,bytes,{ flag:'wx' })
    await execute(false,['-f','mjpeg','-i',file,'-frames:v','1','-c:v','png','-threads','1',
      '-f','image2','-update','1',out],{ workDir,signal,ffmpegBin,timeoutMs:15000 })
    await fileSize(out,workspaceLimits.frameBytes)
    return await readFile(out)
  } finally { await rm(workDir,{ recursive:true,force:true,maxRetries:3 }) }
}

// Serialize online checks and wait for the last one before any upload.
// Keep the original denial (as opposed to the resulting child-process error).
async function monitoredEncode(source,proxy,original,opts) {
  const controller = new AbortController()
  const signal = AbortSignal.any([opts.signal,controller.signal])
  let timer,pending,failure,done=false
  const tick = () => {
    pending = Promise.resolve().then(opts.checkpoint).then(() => {
      if (!done) timer = setTimeout(tick,opts.recheckMs)
    },error => {
      failure = error
      controller.abort()
    })
  }
  timer = setTimeout(tick,opts.recheckMs)
  try { return await encodeProxy(source,proxy,original,{ ...opts,signal }) }
  finally {
    done = true
    clearTimeout(timer)
    await pending
    if (failure) throw failure
    signal.throwIfAborted()
  }
}

export function createMediaProcessingHandler({ db,storage,workRoot,...options }) {
  assertStorageAdapter(storage)
  validate(db && workRoot)
  const config = limits({ recheckMs:10000,...options })
  validate(Number.isSafeInteger(config.recheckMs) && config.recheckMs>=1000 && config.recheckMs<=10000,'INVALID_LIMIT')
  const handler = async ({ job,input,checkpoint,reserveOutput,signal }) => {
    validate(storage.bucket===input.bucket && storage.region===input.region && job.action==='media.process')
    const deadline = AbortSignal.timeout(config.timeoutMs)
    const workDir = await mkdtemp(join(localPath(workRoot),'media-'))
    const opts = { ...config,workDir,checkpoint,signal:AbortSignal.any([signal,deadline]) }
    const source = join(workDir,'source.mp4'),proxy = join(workDir,'proxy.mp4')
    const sourceId = randomUUID()
    const assets = []
    async function upload(kind,file,info,recipe) {
      await checkpoint()
      const { id,recover } = reserveOutput(kind+'-'+assets.length,info.sha256)
      const objectKey = `tenants/${job.tenant_id}/videos/${job.video_id}/cuts/${input.cutVersionId}/${kind}/${id}`
      let objectVersionId
      if (recover) {
        const head = await storage.headObject({ objectKey,signal:opts.signal })
        objectVersionId = objectVersion(head.objectVersionId)
        const hash = createHash('sha256')
        await readObject(storage,{ objectKey,objectVersionId,sizeBytes:info.sizeBytes },checkpoint,opts.signal,
          bytes => hash.update(bytes))
        validate(hash.digest('hex')===info.sha256,'OUTPUT_CHANGED')
      } else {
        const body = createReadStream(file,{ signal:opts.signal })
        try {
          const put = await storage.putObject({ objectKey,body,sizeBytes:info.sizeBytes,signal:opts.signal })
          objectVersionId = objectVersion(put.objectVersionId)
          const head = await storage.headObject({ objectKey,objectVersionId,signal:opts.signal })
          validate(head.objectVersionId===objectVersionId && head.sizeBytes===info.sizeBytes,'OBJECT_CHANGED')
        } finally { body.destroy() }
      }
      assets.push({ kind,id,info,objectKey,objectVersionId,recipe,parent:sourceId })
      return id
    }
    try {
      const fd = await open(source,'wx')
      const hash = createHash('sha256')
      try {
        validate(input.sizeBytes<=config.maxInputBytes,'FILE_SIZE_LIMIT')
        await readObject(storage,input,checkpoint,opts.signal,bytes => {
          hash.update(bytes)
          return fd.writeFile(bytes)
        })
      }
      finally { await fd.close() }
      await checkpoint()
      const original = { ...av(await probeMedia(source,opts)),sha256:hash.digest('hex') }
      validate(original.sizeBytes===input.sizeBytes)
      assets.push({ kind:'source_video',id:sourceId,info:original,objectKey:input.objectKey,
        objectVersionId:objectVersion(input.objectVersionId) })
      await checkpoint()
      const converted = await monitoredEncode(source,proxy,original,opts)
      const craft=options.dossierFrames ? await readMeasurements(original,workDir) : undefined
      const proxyId = await upload('proxy_720p',proxy,converted,proxyRecipe)
      await checkpoint()
      const times = options.dossierFrames ? [0,1,2,3].map(n => n*converted.durationMs/4000) : [0,converted.durationMs/2000]
      const frames = await extractKeyframes(proxy,workDir,options.timestampsSec ?? times,opts)
      for (const frame of frames) await upload('keyframe',frame.path,frame,'proxy-frame-jpeg-v1')
      if (options.audio64k===true) {
        await checkpoint()
        const audio = join(workDir,'audio.m4a')
        await upload('audio_64k',audio,await extractAudio64k(source,audio,opts),'aac-mono-64k-v1')
      }
      opts.signal.throwIfAborted()
      // Publish the complete set in the consumer's fenced success transaction.
      return () => {
        validate(db.isTransaction)
        const now = Date.now()
        for (const asset of assets) insertAsset(db,job,input,asset,now)
        audit(db,{ tenantId:job.tenant_id,personId:job.person_id },'media.verified',job.worker_job_id,
          JSON.stringify({ result:{ sourceAssetId:sourceId,proxyAssetId:proxyId,craft,
            frames:assets.filter(a => a.kind==='keyframe').map(a => ({ id:a.id,timeSec:a.info.timestampSec })) } }),now)
      }
    } finally { await rm(workDir,{ recursive:true,force:true,maxRetries:3 }) }
  }
  return Object.assign(handler,{ workRoot })
}
