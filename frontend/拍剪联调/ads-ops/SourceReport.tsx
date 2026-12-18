import './desk-ops.css'
import { recordOperation } from './operationLog'
import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { IconArrowUpRight, IconX, IconLink, IconFileImport, IconChevronRight } from '@tabler/icons-react'
import { type App, type Card, master } from '../model'
import { Copy } from '../shared'
import {
  type Batch,
  attribute,
  snapshot,
  sandbox,
  storeBatch,
  parseBatch,
  bindings,
  register,
  bindingRef,
  destinations,
  campaignURL,
} from './trace'
import { capable } from '../permissions'

export function Side({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const dlg = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dlg.current!,
      old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    d.showModal()
    return () => {
      d.close()
      document.body.style.overflow = old
    }
  }, [])
  return (
    <dialog
      ref={dlg}
      className={'op-dialog' + (wide ? ' wider' : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="op-inside">
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="关闭" onClick={close}>
            <IconX size={19} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function SourceTool({
  p,
  card,
  plan,
  close,
}: {
  p: App
  card?: string
  plan?: string
  close: () => void
}) {
  const options = destinations(p.db).filter((x) => !card || x.card === card)
  const [selected, pick] = useState(options[0]?.task || ''),
    [base, set] = useState(''),
    [error, warn] = useState(''),
    [list, refresh] = useState(bindings)
  const active = options.find((d) => d.task === selected)
  const current = active && list.find((b) => bindingRef(b, b.plan) === bindingRef(active, plan))
  const link = current && base ? campaignURL(base, current.code) : ''
  function generate() {
    if (!active || !capable(p.me, '投放操作')) return
    try {
      register(active, plan)
      if (!current) recordOperation(p.me.id, '生成渠道码', active.title, active.card)
      refresh(bindings())
      window.dispatchEvent(new Event('xsj-m1'))
      warn('')
    } catch {
      warn('无法保存渠道码，请检查本机存储空间。')
    }
  }
  return (
    <Side title={plan ? '计划专属渠道码' : '作品获客链接'} close={close}>
      <div className="op-flow">
        <p>选好作品和账号，给这条视频生成专属获客链接。</p>
        {!active ? (
          <p className="op-tip">暂无可用的视频号发布任务。</p>
        ) : (
          <>
            <label>
              选择作品和账号
              <select
                aria-label="选择作品和账号"
                value={selected}
                onChange={(e) => {
                  pick(e.target.value)
                  set('')
                  warn('')
                }}
              >
                {options.map((t) => (
                  <option value={t.task} key={t.task}>
                    {t.title} · {t.name} · V{t.rev}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {active.ready
                ? '已发布 · 请使用这条视频的专属链接'
                : '定稿待发 · 发布人可以从作品发布卡复制此码'}
            </small>
            {current ? (
              <>
                <section className="op-code">
                  <small>{plan ? '仅限当前计划' : '仅限这条作品及发布账号'}</small>
                  <div className="between">
                    <b>{current.code}</b>
                    <Copy label="复制渠道码" text={current.code} toast={p.toast} />
                  </div>
                </section>
                <TrySource key={current.code} code={current.code} />
                <label>
                  已有企微获客链接（选填）
                  <input
                    type="url"
                    placeholder="https://work.weixin.qq.com/ca/…"
                    value={base}
                    onChange={(e) => set(e.target.value)}
                  />
                </label>
                {base &&
                  (link ? (
                    <div className="op-tip">
                      <p>{link}</p>
                      <Copy label="复制带码链接" text={link} toast={p.toast} />
                    </div>
                  ) : (
                    <small role="alert">请用不含参数的企微获客助手原链接，勿填视频分享链接或登录地址。</small>
                  ))}
                <small>只在原链接上加一个识别码。使用前请先测试，不会新购链接。</small>
              </>
            ) : (
              <button className="btn primary" onClick={generate}>
                生成渠道码
              </button>
            )}
            {error && <div role="alert">{error}</div>}
          </>
        )}
        <div className="op-tip">
          <b>这条码怎么用？</b>
          <p>把生成的链接放到对应视频的咨询入口。 每条视频单独用一个链接，方便查到客户来自哪条视频。</p>
        </div>
      </div>
    </Side>
  )
}
export function PostChannel({ p, c, id }: { p: App; c: Card; id: string }) {
  const [rows, set] = useState(bindings)
  useEffect(() => {
    const update = () => set(bindings())
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  const item = rows.find(
    (x) =>
      !x.plan &&
      x.card === c.id &&
      x.clip === master(c)?.id &&
      x.account === id &&
      c.publishTasks.some((t) => t.id === x.task && t.status !== 'canceled'),
  )
  if (!item) return null
  return (
    <div className="op-code-mini">
      <small>本作品渠道码　{item.code}</small>
      <Copy text={item.code} label="复制渠道码" toast={p.toast} />
    </div>
  )
}
export function useAttribution() {
  const [data, set] = useState(() => ({ live: snapshot(), codes: bindings() }))
  useEffect(() => {
    const sync = () => set({ live: snapshot(), codes: bindings() })
    window.addEventListener('storage', sync)
    window.addEventListener('xsj-m1', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('xsj-m1', sync)
    }
  }, [])
  return data
}
function ImportBatch({ save, close }: { save: (s: Batch) => void; close: () => void }) {
  const [error, warn] = useState(''),
    [file, set] = useState<Batch>()
  async function read(x?: File) {
    if (!x) return
    set(undefined)
    warn('')
    try {
      if (x.size > 1500000) throw Error('文件过大')
      set(parseBatch(await x.text()))
    } catch (e) {
      warn(e instanceof Error ? e.message : '无法解析汇总')
    }
  }
  return (
    <Side title="导入销售数据" close={close}>
      <div className="op-flow">
        <p>请使用销售系统导出的匿名汇总文件，不要上传客户名单或聊天记录。</p>
        <label>
          选择 JSON 文件
          <input
            type="file"
            aria-label="选择 M1 汇总"
            accept=".json"
            onChange={(e) => void read(e.target.files?.[0])}
          />
        </label>
        {file && (
          <p className="op-tip">
            {file.events.length} 条去重后的事件 · 截至 {new Date(file.asOf).toLocaleString('zh-CN')}
            。这会替换上次的销售数据，不影响海豚的投放记录。
          </p>
        )}
        {error && <div role="alert">{error}</div>}
        <button
          className="btn primary"
          disabled={!file}
          onClick={() => {
            if (file)
              try {
                save(file)
              } catch (e) {
                warn((e as Error).message)
              }
          }}
        >
          确认导入
        </button>
      </div>
    </Side>
  )
}
export function SourceOnFile({ c }: { c: Card }) {
  const { live, codes } = useAttribution()
  if (!live) return null
  const rows = attribute(live, codes).items.filter(
    (x) => x.bind?.card === c.id && x.bind.clip === master(c)?.id,
  )
  return (
    <section className="asset-section">
      <h3>销售反馈</h3>
      <p>
        {rows.length
          ? '首次新增 ' +
            rows.length +
            ' 人，有效客户 ' +
            rows.filter((x) => x.quality === '有效').length +
            ' 人，待核实 ' +
            rows.filter((x) => x.quality === '待核实').length +
            ' 人。'
          : '该作品暂时没有匹配到新客户。'}
      </p>
      <small>仅含作品、计划专属码能确认的客资，截至 {new Date(live.asOf).toLocaleString('zh-CN')}。</small>
    </section>
  )
}

function TrySource({ code }: { code: string }) {
  const [test, run] = useState('')
  const stamp = new Date().toISOString()
  const result = test
    ? attribute(
        {
          schema: 'xsj.m1.sources.v1',
          asOf: stamp,
          events: [
            {
              eventKey: 'dry-test',
              personKey: 'anon_dry',
              relationKey: 'rel_try',
              stateCode: test,
              kind: 'added',
              first: true,
              occurredAt: stamp,
            },
          ],
        },
        bindings(),
      ).items[0]
    : null
  return (
    <div className="op-test">
      <b>试用销售反馈</b>
      <p>只在此窗口演示，不产生客户或投流记录。</p>
      <div className="op-reasons">
        <button aria-pressed={test === code} onClick={() => run(code)}>
          返回专属码
        </button>
        <button aria-pressed={test.startsWith('视频号:')} onClick={() => run('视频号:示例账号')}>
          仅返回昵称
        </button>
        <button aria-pressed={test === 'unknown'} onClick={() => run('unknown')}>
          没有参数
        </button>
      </div>
      {result && (
        <div role="status" className="op-tip">
          {result.bind
            ? '已定位《' +
              result.bind.title +
              '》 · ' +
              result.bind.name +
              ' · V' +
              result.bind.rev +
              ' · ' +
              result.why
            : result.acct
              ? '仅能确认视频号，不能推断是哪条作品。'
              : '来源待确认，不计入单条视频。'}
        </div>
      )}
    </div>
  )
}
export function SourceReport({ p }: { p: App }) {
  const { live, codes } = useAttribution()
  const [form, open] = useState(''),
    [scope, filter] = useState('全部'),
    [inspect, pick] = useState('')
  const sample = useMemo(() => sandbox(p.db), [p.db]),
    current = live
  const { items, excluded } = attribute(current || sample.batch, current ? codes : sample.reg)
  const direct = items.filter((l) => !!l.bind),
    accountOnly = items.filter((l) => !l.bind && l.acct)
  const kind = (l: (typeof items)[number]) => (l.bind ? '来自具体视频' : l.acct ? '只知道账号' : '待确认')
  const groups = new Map<string, typeof items>()
  for (const l of items) {
    if (scope !== '全部' && kind(l) !== scope) continue
    const key = l.bind ? bindingRef(l.bind, l.bind.plan) : l.acct ? 'account' + l.acct : 'unknown' + l.why
    groups.set(key, [...(groups.get(key) || []), l])
  }
  const data = groups.get(inspect),
    source = data?.[0],
    focus =
      source?.bind && p.db.cards.find((c) => c.id === source.bind?.card && master(c)?.id === source.bind.clip)
  const able = !p.me.boss && capable(p.me, '投放操作')
  return (
    <main className="op-page m1-page">
      <div className="between op-title">
        <div>
          <h1>客资来源</h1>
          <small>
            {current
              ? '销售汇总 · ' + new Date(current.asOf).toLocaleString('zh-CN')
              : '销售系统还未连接，以下为示例。'}
          </small>
        </div>
        {able && (
          <div className="row">
            <button className="btn" onClick={() => open('in')}>
              <IconFileImport size={16} />
              导入销售数据
            </button>
            <button className="btn primary" onClick={() => open('code')}>
              <IconLink size={16} />
              作品获客链接
            </button>
          </div>
        )}
      </div>
      <section className="src-sums">
        {[
          ['全部', items.length, '新客户'],
          ['来自具体视频', direct.length, '能查到是哪条视频'],
          ['只知道账号', accountOnly.length, '还不知道是哪条视频'],
          ['待确认', items.length - direct.length - accountOnly.length, '还没有匹配到来源'],
        ].map(([k, num, tip]) => (
          <button key={k} aria-pressed={scope === k} onClick={() => filter(String(k))}>
            <span>{k}</span>
            <strong>{num}</strong>
            <small>{tip}</small>
          </button>
        ))}
      </section>
      <section className="src-box">
        <div className="between">
          <h2>{scope === '全部' ? '视频与账号来源' : scope}</h2>
          <small>{excluded} 条重复添加或转接已排除</small>
        </div>
        <div className="src-row src-head">
          <span>来源</span>
          <span>新增</span>
          <span>销售确认有效</span>
          <span>非目标</span>
          <span>待核实</span>
          <span />
        </div>
        {[...groups].map(([id, rows]) => {
          const l = rows[0]
          return (
            <button key={id} className="src-row" onClick={() => pick(id)}>
              <span>
                <b>{l.bind?.title || l.acct || '来源待确认'}</b>
                <small>
                  {l.bind ? l.acct + ' · V' + l.bind.rev + ' · ' : ''}
                  {l.why}
                </small>
              </span>
              <span data-label="新增">{rows.length}</span>
              {['有效', '非目标', '待核实'].map((q) => (
                <span key={q} data-label={q}>
                  {rows.filter((i) => i.quality === q).length}
                </span>
              ))}
              <IconChevronRight size={16} />
            </button>
          )
        })}
        {!groups.size && <p className="r-none">该分类下暂无新增客资</p>}
      </section>
      <small className="op-foot">同一个客户只算一次。只知道账号时，不算到具体视频。</small>
      {data && source && (
        <Side title="客户从哪里来" close={() => pick('')}>
          <div className="op-flow">
            <h3>{source.bind?.title || source.acct || '来源待确认'}</h3>
            <p>
              {source.bind ? source.acct + ' · V' + source.bind.rev + ' · ' + source.bind.code : source.why}
            </p>
            <div className="op-tip">
              {current ? '销售汇总' : '示例数据'} ·{' '}
              {source.bind
                ? '客户使用了这条视频的专属链接。'
                : source.acct
                  ? '该客户只带视频号名称，无法判断来自哪条视频。'
                  : '本条未计入任何作品。'}
            </div>
            {data.map((x, i) => (
              <div key={x.id} className="between src-event">
                <span>
                  客户 {i + 1}
                  <small>{new Date(x.when).toLocaleString('zh-CN')}</small>
                </span>
                <b>{x.quality}</b>
              </div>
            ))}
            {focus && (
              <button className="btn" onClick={() => p.jump?.('file', focus.id)}>
                查看作品档案 <IconArrowUpRight size={16} />
              </button>
            )}
          </div>
        </Side>
      )}
      {form === 'code' && <SourceTool p={p} close={() => open('')} />}
      {form === 'in' && (
        <ImportBatch
          close={() => open('')}
          save={(b) => {
            storeBatch(b)
            recordOperation(p.me.id, '更新客资', 'M1 客资汇总')
            window.dispatchEvent(new Event('xsj-m1'))
            open('')
            filter('全部')
            p.toast('来源已更新')
          }}
        />
      )}
    </main>
  )
}
