import { useState } from 'react'
import { IconPlus, IconCheck, IconUserPlus, IconLock, IconX, IconExternalLink } from '@tabler/icons-react'
import {
  uid,
  people,
  account,
  rights,
  type App,
  type DB,
  type Channel,
  type Right,
  type Account,
} from './model'
import { impact, policies, transferPending } from './core/publishing'
import { capabilities, type PublishPolicy, name } from './model'
import { SelectPerson, CrewFields, Shell } from './shared'
import { official } from './connections'
import { Badge } from './Publish'
import { configOf, same } from './storage'
import { type Conflict, responsibilities } from './permissions'
type SettingsDraft = Pick<DB, 'members' | 'accounts' | 'defaults'>
function issue(d: SettingsDraft) {
  const has = (id: string, r: Right) => people(d, r).some((m) => m.id === id)
  if (d.members.some((m) => !m.name.trim())) return '请填写成员姓名'
  if (new Set(d.members.map((m) => m.name.trim())).size !== d.members.length)
    return '成员姓名重复，请补上区别称呼'
  const a = d.defaults
  if (!has(a.reviewer, '审稿') || !has(a.worker, '拍摄') || !has(a.judge, '审片'))
    return '请检查默认审稿、拍摄和审片人'
  if(a.editor===a.worker) return '拍摄、剪辑需分别指定不同的人'
  if (!has(a.editor || '', '剪辑')) return '请指定有剪辑权限的默认剪辑人'
  if (a.judge === a.editor) return '剪辑与最终审片人需要分开'
  if (!a.targets.length || !a.targets.every((id) => account(d, id)?.active))
    return '请至少选择一个启用的默认发布账号'
  if (d.accounts.some((x) => !x.name.trim() || !x.handle.trim())) return '请补全平台、账号名和识别备注'
  const keys = d.accounts.map((x) => x.channel + x.name.trim())
  if (new Set(keys).size !== keys.length) return '同平台账号名称重复，请使用不同的识别名称'
  if (
    d.accounts.some(
      (x) =>
        x.active &&
        (a.policy === 'OPS_CENTRALIZED' || (a.policy === 'BY_ACCOUNT' && x.rule === 'ops')) &&
        !d.members.some((m) => m.id === x.opsId && has(m.id, '发布') && m.capabilities?.length),
    )
  )
    return '请为运营发片账号选择有发布权的运营成员'
  return ''
}
export function validateSettings(latest: DB, draft: SettingsDraft): Conflict[] {
  const general = issue(draft),
    d = { ...latest, ...draft }
  return [...(general ? [{ message: general }] : []), ...d.cards.flatMap((c) => responsibilities(d, c))]
}
export default function Settings({ p }: { p: App }) {
  const { me, db, save } = p
  const [base, reset] = useState(() => configOf(db)),
    [draft, set] = useState(() => structuredClone(base)),
    [checked, show] = useState(false)
  const errors = checked ? validateSettings(db, draft) : []
  const change = (fn: (d: SettingsDraft) => void) => {
    const d = structuredClone(draft)
    fn(d)
    set(d)
  }
  const [saving, setSaving] = useState(false)
  const [preview, confirm] = useState(false),
    [transfer, setTransfer] = useState(false)
  const changed =
    base.defaults.policy !== draft.defaults.policy ||
    draft.accounts.some((a) => {
      const old = base.accounts.find((x) => x.id === a.id)
      return old && (old.rule !== a.rule || old.opsId !== a.opsId)
    })
  const pending = impact({ ...db, ...draft })
  async function submit() {
    if (saving) return
    show(true)
    if (validateSettings(db, draft).length) return
    if (changed && !preview) {
      confirm(true)
      return
    }
    setSaving(true)
    const next = {
      members: draft.members.map((m) => ({ ...m, name: m.name.trim() })),
      accounts: draft.accounts.map((a) => ({
        ...a,
        name: a.name.trim(),
        handle: a.handle.trim(),
        ip: a.ip?.trim() || '',
      })),
      defaults: { ...draft.defaults, policyVersion: (base.defaults.policyVersion || 1) + Number(changed) },
    }
    if (
      await save((d) => {
        if (!same(configOf(d), base)) throw Error('其他标签页已修改设置，请放弃更改后重新核对')
        if (
          !me.rights.includes('管理') ||
          (!me.boss &&
            next.members.some(
              (m) =>
                m.rights.includes('管理') !== !!d.members.find((x) => x.id === m.id)?.rights.includes('管理'),
            ))
        )
          throw Error('只有老板可以调整管理权限')
        const problem = validateSettings(d, next)[0]
        if (problem) throw Error(problem.message)
        if (
          !me.boss &&
          next.members.some(
            (m) => !same(m.capabilities || [], d.members.find((x) => x.id === m.id)?.capabilities || []),
          )
        )
          throw Error('仅老板可变更运营能力')
        if (changed && transfer && d.storeVersion !== db.storeVersion) throw Error('任务已变化，请重新预览')
        Object.assign(d, next)
        if (changed && transfer) transferPending(d, me)
      }, '分工已保存，默认人员对新卡生效')
    ) {
      confirm(false)
      setTransfer(false)
      reset(next)
      set(next)
      show(false)
    }
    setSaving(false)
  }
  const config = draft.defaults
  return (
    <main className="settings">
      <div className="between top">
        <div>
          <h1>默认分工与发布账号</h1>
          <p>拍摄上传原片并负责交接，剪辑确认接收后制作。每条任务可分别调整负责人。</p>
        </div>
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              reset(configOf(db))
              set(structuredClone(configOf(db)))
              show(false)
            }}
          >
            放弃更改
          </button>
          <button className="btn primary" disabled={saving} onClick={submit}>
            <IconCheck size={16} />
            保存设置
          </button>
        </div>
      </div>
      {errors.length > 0 && (
        <div className="notice stack slim" role="alert">
          {errors.map((e, i) => (
            <div className="between" key={'issue:' + i}>
              <span>
                {e.cardId && '《' + db.cards.find((x) => x.id === e.cardId)?.title + '》'}
                {e.message}
              </span>
              {e.cardId && (
                <button className="link3" onClick={() => p.open(e.cardId!, true)}>
                  去交接 · {e.role}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <section className="box stack">
        <h3>新卡默认分工</h3>
        <div className="three defaults">
          <SelectPerson
            d={draft}
            role="审稿"
            label="默认审稿人"
            value={config.reviewer}
            set={(id) => change((d) => (d.defaults.reviewer = id))}
          />
          <CrewFields
            d={draft}
            prefix="默认"
            worker={config.worker}
            cut={config.editor || ''}
            change={(worker, editor) => change((d) => Object.assign(d.defaults, { worker, editor }))}
          />
          <SelectPerson
            d={draft}
            role="审片"
            label="默认审片人"
            value={config.judge}
            set={(id) => change((d) => (d.defaults.judge = id))}
          />
        </div>
        <small>
          {config.policy === 'FOLLOW_EDITOR'
            ? '默认由剪辑把同一作品发到所有选中的账号。'
            : policies[config.policy!]}
        </small>
      </section>
      <details className="box r-config">
        <summary>更改默认发布人</summary>
        <section className="between">
          <div>
            <h3>由谁发布</h3>
            <small>默认仅影响新任务</small>
          </div>
          <label>
            默认安排
            <select
              value={config.policy}
              onChange={(e) => change((d) => (d.defaults.policy = e.target.value as PublishPolicy))}
            >
              {Object.entries(policies).map(([value, label]) => (
                <option key={'policy:' + value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </section>
      </details>
      {preview && (
        <Shell title="发布策略影响预览" close={() => confirm(false)}>
          <div className="stack">
            <h3>{policies[config.policy!]}</h3>
            <p>默认仅对新任务生效。{pending.length} 条未开始，其他进行中、已完成与锁定任务保持原归属。</p>
            {pending.map(({ c, t, assigneeId }) => (
              <p key={'impact:' + t.id}>
                {c.title} · {account(draft, t.accountId)?.name}　{name(db, t.assigneeId)} →{' '}
                {name({ ...db, ...draft }, assigneeId)}
              </p>
            ))}
            <label className="check">
              <input type="checkbox" checked={transfer} onChange={(e) => setTransfer(e.target.checked)} />
              同时交接历史未开始任务
            </label>
            <button className="btn primary" disabled={saving} onClick={submit}>
              确认生效
            </button>
          </div>
        </Shell>
      )}
      <details className="box r-config">
        <summary>成员与权限　{draft.members.length} 人</summary>
        <section className="stack slim">
          <div className="between">
            <h3>成员分工</h3>
            <button
              className="link3"
              onClick={() =>
                change((d) => {
                  d.members.push({ id: uid(), name: '', capabilities: [], rights: ['拍摄', '剪辑', '发布'] })
                })
              }
            >
              <IconUserPlus size={16} />
              添加成员
            </button>
          </div>
          {draft.members.map((m, i) => (
            <div key={'member:' + m.id} className="person-line">
              <label className="row">
                <input
                  className="input person"
                  aria-label={'成员姓名 ' + (i + 1)}
                  maxLength={18}
                  placeholder="成员姓名"
                  disabled={!!m.boss || m.id === me.id}
                  value={m.name}
                  onChange={(e) => change((d) => (d.members[i].name = e.target.value))}
                />
                <small className="position">
                  {m.boss
                    ? '老板'
                    : !m.rights.length
                      ? '已停用'
                      : m.rights.includes('拍摄')
                        ? m.rights.includes('剪辑')
                          ? '可分别接拍摄或剪辑任务'
                          : '专职拍摄'
                        : m.rights.includes('剪辑')
                          ? '专职剪辑'
                          : m.rights.includes('发布')
                            ? '运营'
                            : '稿件'}
                </small>
              </label>
              <div className="rights">
                {rights.map((r) => (
                  <label key={'permission:' + r} className="check">
                    <input
                      type="checkbox"
                      checked={m.rights.includes(r)}
                      disabled={!!m.boss || (r === '管理' && !me.boss)}
                      onChange={() =>
                        change((d) => {
                          d.members[i].rights = m.rights.includes(r)
                            ? m.rights.filter((k) => k !== r)
                            : [...m.rights, r]
                        })
                      }
                    />
                    {r}
                  </label>
                ))}
                <div className="rights capability-row">
                  {capabilities.map((r) => (
                    <label key={'cap:' + r} className="check">
                      <input
                        type="checkbox"
                        checked={!!m.capabilities?.includes(r)}
                        disabled={!me.boss || !!m.boss}
                        onChange={() =>
                          change((d) => {
                            const a = d.members[i].capabilities || []
                            d.members[i].capabilities = a.includes(r) ? a.filter((x) => x !== r) : [...a, r]
                          })
                        }
                      />
                      {r}
                    </label>
                  ))}
                </div>
              </div>
              {!db.members.some((t) => t.id === m.id) ? (
                <button
                  aria-label="移除新成员"
                  className="icon-btn"
                  onClick={() => change((d) => d.members.splice(i, 1))}
                >
                  <IconX />
                </button>
              ) : !m.boss && m.id !== me.id && !m.rights.includes('管理') ? (
                <button
                  className="plain"
                  onClick={() =>
                    change((d) => {
                      d.members[i].rights = m.rights.length
                        ? []
                        : db.members.find((t) => t.id === m.id)?.rights.length
                          ? db.members.find((t) => t.id === m.id)!.rights
                          : ['拍摄']
                    })
                  }
                >
                  {m.rights.length ? '停用' : '启用'}
                </button>
              ) : (
                <IconLock size={16} />
              )}
            </div>
          ))}
          <small>只有老板能授予或取消管理权限。停用前先交接在办卡片。这里的权限只用于前端演示。</small>
        </section>
      </details>
      <details className="box r-config">
        <summary>发布账号　{draft.accounts.length} 个</summary>
        <section className="stack slim">
          <div className="between">
            <h3>发布账号</h3>
            <button
              className="link3"
              onClick={() =>
                change((d) =>
                  d.accounts.unshift({ id: uid(), channel: '视频号', name: '', handle: '', active: true }),
                )
              }
            >
              <IconPlus size={15} />
              添加账号
            </button>
          </div>
          <small>选择默认发布渠道。新增账号需要手动勾选。</small>
          {draft.accounts.map((a, i) => {
            const update = (patch: Partial<Account>) =>
              change((d) => {
                Object.assign(d.accounts[i], patch)
              })
            const exists = db.accounts.some((t) => t.id === a.id)
            return (
              <div key={'account:' + a.id} className="acct-line">
                <div className="between">
                  <Badge channel={a.channel} />
                  <a href={official[a.channel]} target="_blank" rel="noopener noreferrer">
                    打开官方登录页 <IconExternalLink size={14} />
                  </a>
                </div>
                <div className="acct-fields">
                  <label>
                    平台
                    <select
                      disabled={exists}
                      value={a.channel}
                      onChange={(e) => update({ channel: e.target.value as Channel })}
                    >
                      <option>视频号</option>
                      <option>抖音</option>
                    </select>
                  </label>
                  <label>
                    账号名称
                    <input
                      placeholder="平台上的名字"
                      value={a.name}
                      maxLength={42}
                      onChange={(e) => update({ name: e.target.value })}
                    />
                  </label>
                  <label>
                    公开 ID 或备注
                    <input
                      placeholder="如主号、头像特征"
                      value={a.handle}
                      maxLength={64}
                      onChange={(e) => update({ handle: e.target.value })}
                    />
                  </label>
                  <label>
                    归属出镜人
                    <input
                      list="ips"
                      placeholder="留空为通用"
                      value={a.ip || ''}
                      onChange={(e) => update({ ip: e.target.value })}
                    />
                  </label>
                </div>
                <div className="between">
                  <label>
                    业务线
                    <select
                      value={a.businessLine || 'unknown'}
                      onChange={(e) => update({ businessLine: e.target.value as Account['businessLine'] })}
                    >
                      <option value="unknown">待确认</option>
                      <option value="B">B 教培机构</option>
                      <option value="C">C 示例课堂</option>
                    </select>
                  </label>
                  {config.policy !== 'FOLLOW_EDITOR' && (
                    <label>
                      默认运营发布人
                      <select value={a.opsId || ''} onChange={(e) => update({ opsId: e.target.value })}>
                        <option value="">待指定</option>
                        {draft.members
                          .filter((m) => m.rights.includes('发布') && m.capabilities?.length)
                          .map((m) => (
                            <option key={'ops:' + m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {config.policy === 'BY_ACCOUNT' && (
                    <label>
                      混发规则
                      <select
                        value={a.rule || 'editor'}
                        onChange={(e) => update({ rule: e.target.value as Account['rule'] })}
                      >
                        <option value="editor">剪辑发</option>
                        <option value="ops">运营发</option>
                      </select>
                    </label>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={!a.active}
                      checked={config.targets.includes(a.id)}
                      onChange={() =>
                        change((d) => {
                          d.defaults.targets = config.targets.includes(a.id)
                            ? config.targets.filter((id) => id !== a.id)
                            : [...config.targets, a.id]
                        })
                      }
                    />
                    默认发布到该账号
                  </label>
                  {exists ? (
                    <button
                      className="plain"
                      onClick={() =>
                        change((d) => {
                          d.accounts[i].active = !a.active
                          d.defaults.targets = config.targets.filter((id) => id !== a.id)
                        })
                      }
                    >
                      {a.active ? '停用账号' : '启用账号'}
                    </button>
                  ) : (
                    <button
                      className="plain"
                      onClick={() =>
                        change((d) => {
                          d.accounts.splice(i, 1)
                          d.defaults.targets = config.targets.filter((id) => id !== a.id)
                        })
                      }
                    >
                      移除
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          <small>
            这里仅登记分工，发布人须在平台取得对应账号权限，在官方页面扫码确认。请勿填写密码或验证码。
          </small>
        </section>
      </details>
      {errors.length > 0 && <small role="alert">请查看顶部的 {errors.length} 项交接提示</small>}
    </main>
  )
}
