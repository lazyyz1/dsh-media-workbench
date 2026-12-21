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
