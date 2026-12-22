import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { sha256 } from '../shared/contracts/office-identity-v1.mjs'
import { workspace,mediaFixture,sessions,videos } from './support/media.mjs'
import { runOnce } from '../worker/consumer.mjs'
import { validateSourceVideo, inspectMp4Atoms, transcodeProxy720p, extractAudio64k, extractKeyframes,
  createMediaProcessingHandler, probeMedia } from '../worker/ffmpeg-pipeline.mjs'

const ffmpeg = (...args) => promisify(execFile)('ffmpeg',['-v','error','-nostdin','-n',...args],
  { timeout:30000,windowsHide:true })
async function synth(dir,dimensions='180x320',audio=true) {
  const path = join(dir,'test input.mp4')
  await ffmpeg('-f','lavfi','-i','testsrc2=size='+dimensions+':rate=24:duration=2',
    ...audio ? ['-f','lavfi','-i','sine=frequency=440:sample_rate=44100:duration=2','-c:a','aac'] : [],
    '-threads','2','-c:v','libx264','-pix_fmt','yuv420p',path)
  return path
}

test('真实竖屏带声源片、代理片顶层 moov、压缩音频、候选帧及完整字节指纹',async t => {
  const root = await workspace(t)
  const source = await synth(root)
  const src = await validateSourceVideo(source)
  assert.equal(src.sha256,sha256(await readFile(source)))
  assert.equal(src.durationMs,2000)
  assert.equal(src.audioCount,1)
  const path = join(root,'proxy.mp4')
  const info = await transcodeProxy720p(source,path)
  assert.deepEqual([info.width,info.height,info.rotationDeg,info.videoCodec,info.audioCodec,info.pixelFormat],
    [720,1280,0,'h264','aac','yuv420p'])
  const bytes = await readFile(path)
  assert.equal(bytes.toString('ascii',info.atoms.moov+4,info.atoms.moov+8),'moov')
  assert.equal(bytes.toString('ascii',info.atoms.mdat+4,info.atoms.mdat+8),'mdat')
  assert.ok(info.atoms.moov<info.atoms.mdat)
  assert.ok(Math.abs(info.durationMs-src.durationMs)<100)
  assert.equal(info.sha256,sha256(bytes))
  const audio = join(root,'audio.m4a')
  const track = await extractAudio64k(source,audio)
  assert.equal(track.audioCodec,'aac')
  assert.ok(track.audioBitrate>50000 && track.audioBitrate<80000)
  assert.equal(track.sha256,sha256(await readFile(audio)))
  const frames = await extractKeyframes(source,join(root,'frames'),[0,0.9,1.6])
  assert.equal(frames.length,3)
  for (const frame of frames) {
    const raw = await readFile(frame.path)
    assert.equal(raw.subarray(0,3).toString('hex'),'ffd8ff')
    assert.equal(frame.sha256,sha256(raw))
  }
})

test('真实横向编码加显示矩阵旋转，720p 按显示方向归一零度',async t => {
  const root = await workspace(t)
  const source = await synth(root,'320x180')
  const rotated = join(root,'rotated.mp4')
  await ffmpeg('-display_rotation:v:0','90','-i',source,'-c','copy',rotated)
  const info = await probeMedia(rotated)
  assert.deepEqual([info.width,info.height],[320,180])
  assert.ok([90,270].includes(info.rotationDeg))
  const proxy = await transcodeProxy720p(rotated,join(root,'portrait.mp4'))
  assert.deepEqual([proxy.width,proxy.height,proxy.rotationDeg],[720,1280,0])
  const wide = await transcodeProxy720p(source,join(root,'wide.mp4'))
  assert.deepEqual([wide.width,wide.height],[1280,720])
})

test('拒绝缺音轨、超像素、超时长、过多轨道、越界抽帧、伪造原子及超限输出',async t => {
  const root = await workspace(t)
  const silent = await synth(root,'180x320',false)
  await assert.rejects(validateSourceVideo(silent),/MISSING_AV/)
  const input = await synth(await workspace(t))
  for (const limits of [{ maxPixels:100 },{ maxDurationSec:1 },{ maxTracks:1 },{ maxInputBytes:5 }])
    await assert.rejects(validateSourceVideo(input,limits))
  await assert.rejects(extractKeyframes(input,root,[2]),/INVALID_TIMESTAMPS/)
  await assert.rejects(transcodeProxy720p(input,join(root,'small.mp4'),{ maxOutputBytes:1024 }))
  const fake = join(root,'fake.mp4')
  await writeFile(fake,Buffer.from('\x00\x00\x00\x0cfreemoov\x00\x00\x00\x08mdat','binary'))
  await assert.rejects(inspectMp4Atoms(fake),/FASTSTART_REQUIRED/)
})

test('真实 HTTP 分片 → 持久任务 → 校验、转码、抽帧、不可变入库 → 剪辑显式送审与回放',async t => {
  const ctx = await mediaFixture(t)
  const { db,root,storage,worker,request,cut } = ctx
  const data = await readFile(await synth(root))
  const workRoot = join(root,'work')
  await mkdir(workRoot)
  const { sessionId } = await ctx.enqueue(data)
  const handler = createMediaProcessingHandler({ db,storage,workRoot })
  assert.equal(await runOnce({ ...worker,handlers:{ 'media.process':handler } }),'succeeded')
  assert.deepEqual(await readdir(workRoot),[])
  const assets = db.prepare('SELECT * FROM media_assets ORDER BY rowid').all()
  assert.deepEqual(assets.map(a => a.asset_kind),['source_video','proxy_720p','keyframe','keyframe'])
  const [source,proxy] = assets
  assert.equal(source.sha256,sha256(data))
  assert.equal(proxy.derivation_recipe_version,'proxy-720p-h264-aac-v1')
  assert.deepEqual([proxy.width,proxy.height],[720,1280])
  for (const asset of assets) {
    const raw = await storage.getObjectRange({ objectKey:asset.object_key,objectVersionId:asset.object_version_id })
    assert.equal(asset.sha256,sha256(raw.body))
    assert.equal(asset.size_bytes,raw.body.length)
    if (asset!==source) assert.equal(asset.derived_from_asset_id,source.asset_id)
  }
  assert.throws(() => db.exec("UPDATE media_assets SET sha256=lower(hex(randomblob(32)))"),/Immutable/)
  const progress = await request(sessions+'/'+sessionId)
  assert.equal(progress.jobStatus,'succeeded')
  assert.equal(progress.sourceAssetId,source.asset_id)
  assert.equal(progress.proxyAssetId,proxy.asset_id)
  const result = await request(videos+'/cuts',{ stage:'fine_cut',cutVersionId:cut.cutVersionId,version:1,
    sourceAssetId:source.asset_id,proxyAssetId:proxy.asset_id,designatedReviewerId:'review' })
  assert.equal(result.status,'ready_for_review')
  const { handle } = await request(videos+'/cuts/'+cut.cutVersionId+'/playback',{},200,'review')
  const response = await ctx.call('/playback/'+handle,{ headers:{ authorization:ctx.tokens.review,range:'bytes=4-7' } })
  assert.equal(response.status,206)
  assert.equal(await response.text(),'ftyp')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('执行中撤权与无效媒体均清除本次工作目录，禁止遗留部分资产',async t => {
  const { db,root,storage,worker,enqueue,control } = await mediaFixture(t)
  const workRoot = join(root,'work')
  await mkdir(workRoot)
  await enqueue()
  const handler = createMediaProcessingHandler({ db,storage,workRoot })
  const opts = { ...worker,handlers:{ 'media.process':handler } }
  assert.equal(await runOnce(opts),'retry')
  assert.deepEqual(await readdir(workRoot),[])
  const get = storage.getObjectRange
  storage.getObjectRange = async ref => {
    const result = await get(ref)
    control.status = 'INVALID'
    return result
  }
  assert.equal(await runOnce({ ...opts,clock:() => worker.clock()+1000 }),'cancelled')
  assert.deepEqual(await readdir(workRoot),[])
  assert.equal(db.prepare('SELECT count(*) n FROM media_assets').get().n,0)
})

test('代理片上传响应丢失后重启，按已记录意图回读并核对字节，不重复上传',async t => {
  const { db,root,storage,worker,enqueue } = await mediaFixture(t)
  const workRoot = join(root,'work')
  await mkdir(workRoot)
  await enqueue(await readFile(await synth(root)))
  const put = storage.putObject
  let writes = 0
  storage.putObject = async ref => {
    const result = await put(ref)
    if (ref.objectKey.includes('/proxy_720p/') && ++writes===1) throw new Error('response lost')
    return result
  }
  const run = delta => runOnce({ ...worker,clock:() => worker.clock()+delta,
    handlers:{ 'media.process':createMediaProcessingHandler({ db,storage,workRoot }) } })
  assert.equal(await run(0),'retry')
  assert.equal(db.prepare('SELECT count(*) n FROM media_assets').get().n,0)
  assert.equal(await run(1000),'succeeded')
  assert.equal(writes,1)
  assert.equal(db.prepare('SELECT count(*) n FROM media_assets').get().n,4)
  assert.deepEqual(await readdir(workRoot),[])
})

test('单遍与独立解码差分：快启源首中尾截断及仅 AAC 包损坏均拒绝',async t => {
  const dir = await workspace(t)
  const fast = join(dir,'fast.mp4')
  await ffmpeg('-i',await synth(dir),'-c','copy','-movflags','+faststart',fast)
  const data = await readFile(fast)
  const { stdout } = await promisify(execFile)('ffprobe',['-v','error','-show_packets','-of','json',fast],{windowsHide:true})
  const packets = JSON.parse(stdout).packets
  const audio = packets.filter(p => p.codec_type==='audio')[30]
  const video = packets.filter(p => p.codec_type==='video')
  function corrupt(packet) {
    const bytes = Buffer.from(data)
    bytes.fill(255,+packet.pos,+packet.pos+Number(packet.size))
    return bytes
  }
  for (const [index,bytes] of [data.subarray(0,+packets[0].pos+40),data.subarray(0,data.length/2),
    data.subarray(0,-100),corrupt(audio),corrupt(video[0]),corrupt(video[24]),corrupt(video.at(-1))].entries()) {
    const path = join(dir,index+'.mp4')
    await writeFile(path,bytes)
    // Frozen pre-change dual-stream decode gate, including nonempty stderr.
    const prior = async()=>{
      const {stderr} = await ffmpeg('-xerror','-filter_threads','2','-protocol_whitelist','file','-threads','2',
        '-max_pixels','8847360','-max_streams','4','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
        '-i',path,'-map','0:v:0','-map','0:a:0','-f','null','-')
      if (stderr.trim()) throw Error('FFMPEG_FAILED')
    }
    await assert.rejects(prior())
    await assert.rejects(validateSourceVideo(path))
    await assert.rejects(transcodeProxy720p(path,join(dir,index+'-out.mp4')))
  }
})

test('单遍与独立校验差分：缺流时长、额外音轨、时长与字节限额均关闭',async t => {
  const dir = await workspace(t)
  const src = await synth(dir)
  const extra = join(dir,'more.mp4'),unknown = join(dir,'tracks.mkv')
  await ffmpeg('-i',src,'-map','0','-map','0:a','-c','copy',extra)
  await ffmpeg('-i',src,'-c','copy',unknown)
  for (const [file,limits] of [[extra,{}],[unknown,{}],[src,{maxDurationSec:1}],[src,{maxInputBytes:100}]]) {
    await assert.rejects(validateSourceVideo(file,limits))
    await assert.rejects(transcodeProxy720p(file,join(dir,'no.mp4'),limits))
  }
})

test('单遍 60fps、变帧率逐帧时间戳与旋转方向保持',async t => {
  const dir = await workspace(t)
  const file = join(dir,'vfr.mp4'),rotated = join(dir,'rotated.mp4'),out = join(dir,'out.mp4')
  await ffmpeg('-f','lavfi','-i','testsrc2=size=320x180:rate=60:duration=2','-f','lavfi','-i','sine=duration=2',
    '-vf',"select='lt(t,1)+not(mod(n,2))'",'-fps_mode','passthrough','-c:v','libx264','-c:a','aac',file)
  await ffmpeg('-display_rotation:v:0','90','-i',file,'-c','copy',rotated)
  const src = await validateSourceVideo(rotated)
  const proxy = await transcodeProxy720p(rotated,out)
  assert.equal(proxy.height,1280)
  assert.equal(src.rotationDeg%180,90)
  async function pts(path) {
    const {stdout} = await promisify(execFile)('ffprobe',['-v','error','-select_streams','v','-show_entries',
      'packet=pts_time','-of','json',path],{ windowsHide:true })
    return JSON.parse(stdout).packets.map(p => Number(p.pts_time)).sort((a,b)=>a-b)
  }
  const frames = await pts(rotated),actual = await pts(out)
  assert.equal(frames.length,90)
  assert.deepEqual(actual,frames)
})

for (const stop of ['revoked','recovery']) test('长转码定时复验立即中止且不上传 '+stop,{timeout:30000},async t=>{
  const {db,root,worker,storage,enqueue} = await mediaFixture(t)
  const source = join(root,'long.mp4'),workRoot = join(root,'work')
  await mkdir(workRoot)
  await ffmpeg('-f','lavfi','-i','testsrc2=size=320x180:rate=60:duration=30',
    '-f','lavfi','-i','sine=duration=30','-c:a','aac','-c:v','libx264','-preset','ultrafast','-threads','2',source)
  await enqueue(await readFile(source))
  let start,halt=false,checks=0,writes=0
  const handler = createMediaProcessingHandler({db,storage,workRoot,recheckMs:1000})
  const get = storage.getObjectRange
  storage.getObjectRange = async ref=>{
    const result = await get(ref)
    start=performance.now()
    return result
  }
  storage.putObject = async()=>{ writes++; throw Error('unexpected upload') }
  const due = ()=>start && performance.now()-start>=900
  const status = await runOnce({...worker,handlers:{'media.process':handler},
    blocked:()=>{ if (stop==='recovery' && due()) halt=true; return halt },
    authorityClient:{async checkAuthorization(){
      assert.equal(db.isTransaction,false)
      if (due()) checks++
      return {status:due() && stop==='revoked' ? 'INVALID' : 'VALID'}
    }}})
  assert.equal(status,stop==='revoked' ? 'cancelled' : 'retry')
  assert.equal(checks,stop==='revoked' ? 1 : 0)
  assert.equal(halt,stop==='recovery')
  assert.equal(writes,0)
  assert.equal(db.prepare('SELECT count(*) n FROM media_assets').get().n,0)
  assert.deepEqual(await readdir(workRoot),[])
})
