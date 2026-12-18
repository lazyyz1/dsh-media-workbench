import React, { useEffect, useState, useRef } from 'react'
import {
  IconMovie,
  IconChartBar,
  IconClipboardCheck,
  IconLayoutKanban,
  IconCalendar,
  IconVideo,
  IconBook2,
  IconTargetArrow,
  IconUsers,
  IconSettings,
  IconHistory,
  IconCheck,
  IconChevronDown,
  IconArrowUpRight,
  IconScissors,
} from '@tabler/icons-react'
import { has } from './拍剪联调/model'
import { key, initial, saved } from './拍剪联调/storage'
import { capable, manages, productionAccess } from './拍剪联调/permissions'
import { makeURL, ns } from './bridge'

export const canOperate = (m) => capable(m, '资金查看')
export const canWrite = (m) => has(m, '交稿')
const prefix = 'media.navigation.'
const slot = (m, k) => prefix + m.id + '.' + k
const stash = (k, v) => {
  try {
    sessionStorage.setItem(k, v)
  } catch {}
}
export function identify(m) {
  stash(key + '-who', m.id)
  if (canWrite(m)) stash(ns + 'writer', m.id)
}
export function userContext() {
  const db = initial()
  const members = db?.members.filter((m) => m.rights.length) || []
  const me =
    members.find((m) => m.id === saved(key + '-who')) ||
    members.find((m) => m.id === 'ops') ||
    members.find(canOperate) ||
    members[0]
  return { db, me }
}
export const roleLabel = (m) =>
  m.boss
    ? '老板'
    : !productionAccess(m)
      ? '投手'
      : manages(m) || canWrite(m)
        ? '运营'
        : has(m, '剪辑') && has(m, '拍摄')
          ? '拍摄 / 剪辑'
          : has(m, '拍摄')
            ? '拍摄'
            : '剪辑'
export const bookRoute = (demo = false, id = '') =>
  '#knowledge/' + (demo ? 'demo' : 'team') + (id ? '/' + encodeURIComponent(id) : '')
export const verdictLabel = (v) =>
  ({ 证据不足: '数据还不够', 初步支持: '这次有改善', 需要修正: '这次没改善', 待验证: '下次再看' })[v] || v
export const displayTitle = (s) => String(s || '').replace(/ · 验证回写$/, ' · 后续效果')
export function usePageState(id, field, def) {
  const user = id || saved(key + '-who') || 'ops',
    k = prefix + user + '.filters.' + field
  const [v, set] = useState(() => {
    try {
      return JSON.parse(saved(k)) ?? def
    } catch {
      return def
    }
  })
  useEffect(() => stash(k, JSON.stringify(v)), [v, k])
  return [v, set]
}
const tabs = (m, area) =>
  area === 'ops'
    ? [
        ['ads', '投流数据', IconChartBar],
        ['video', '视频数据', IconVideo],
        ['review', '作品复盘', IconClipboardCheck],
        ...(!m.boss && capable(m, '投放操作') ? [['sources', '客资来源', IconUsers]] : []),
      ]
    : [
        ...(m.boss ? [['home', '工作概览', IconClipboardCheck]] : []),
        ['board', manages(m) ? '制作管理' : has(m,'拍摄') && !has(m,'剪辑')?'我的拍摄':has(m,'剪辑')&&!has(m,'拍摄')?'我的剪辑':'我的任务', IconLayoutKanban],
        ['calendar', '拍剪排期', IconCalendar],
        ['library', '作品库', IconMovie],
      ]
function fallback(m, area) {
  if (area === 'ops') return '#ads'
  return makeURL(m.id, { page: m.boss ? 'home' : 'board' })
}
export function destination(m, area) {
  const prev = saved(slot(m, area))
  if (
    area === 'ops' &&
    (/^#(ads|video|review)(\/|$)/.test(prev) || prev === makeURL(m.id, { page: 'sources' }))
  )
    return prev
  if (area === 'make' && tabs(m, area).some(([id]) => prev === makeURL(m.id, { page: id }))) return prev
  return fallback(m, area)
}
export function MediaNav({ db, me, active, demo=false, selectPage, reset, identity, menu, drop }) {
  const [openLocal, show] = useState(false)
  const open = menu ?? openLocal,
    toggle = drop || show,
    profile = useRef(null)
  const canMake = productionAccess(me),
    canAds = canOperate(me)
  const book = active === 'knowledge'
  const area = book
    ? saved(slot(me, 'area')) || (canAds ? 'ops' : 'make')
    : ['ads', 'video', 'review', 'sources'].includes(active)
      ? 'ops'
      : 'make'
  const list = tabs(me, area)
  const hash = location.hash
  useEffect(() => {
    if (((area === 'make' && !book) || active === 'sources') && !hash.startsWith('#make?')) return
    if (active === 'sources' && new URLSearchParams(hash.split('?')[1]).get('demo') !== me.id) return
    identify(me)
    if (book) return
    stash(slot(me, 'area'), area)
    if (['team', 'boss-board'].includes(active)) return
    const address =
      active === 'review'
        ? hash
        : active === 'ads' || active === 'video'
          ? '#' + active
          : makeURL(me.id, { page: active })
    stash(slot(me, area), address)
    if (active === 'review') stash(slot(me, 'review'), address)
  }, [me.id, active, area, hash])
  useEffect(() => {
    if (!open) return
    const close = (e) => {
      if (e.key === 'Escape' || (e.type === 'pointerdown' && !profile.current?.contains(e.target)))
        toggle(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])
  function visit(url) {
    toggle(false)
    if (location.hash !== url) location.hash = url
  }
  function changeArea(k) {
    if (!book && area === k && !['team', 'boss-board'].includes(active)) return
    visit(destination(me, k))
  }
  function page(id) {
    if (id === active) return
    if (id === 'review') return visit(saved(slot(me, 'review')) || '#review/6/paid')
    if (id === 'ads' || id === 'video') return visit('#' + id)
    if (selectPage && !book) return selectPage(id)
    visit(makeURL(me.id, { page: id }))
  }
  function switchUser(m) {
    toggle(false)
    if (me.id === m.id) return
    identify(m)
    const nextArea = productionAccess(m) ? 'make' : 'ops'
    if (identity && area==='make' && nextArea === 'make') identity(m)
    else if (nextArea === 'ops') {
      const target = destination(m, 'ops')
      if (location.hash === target) window.dispatchEvent(new Event('media-user'))
      else visit(target)
    } else visit(fallback(m, 'make'))
  }
  const workspaces = [
    ...(canMake ? [['make', '拍剪工作台', IconScissors]] : []),
    ...(canAds ? [['ops', '运营投手', IconChartBar]] : []),
  ]
  return (
    <div className="media-nav">
      <div className="mn-row">
        <div className="mn-in">
          <div className="mn-brand">
            <svg viewBox="0 0 36 36" width="33" height="33" aria-hidden="true">
              <rect x="1" y="1" width="34" height="34" rx="10" fill="#2358de" />
              <path fill="#b6d6ff" d="M20 8h7L14 28H7z" />
              <path fill="#fff" d="M7 8h7l13 20h-7z" />
              <path fill="#fff" d="M25 14l6 4-6 4z" />
            </svg>
            <strong>鑫世界</strong>
            <span>新媒体</span>
          </div>
          <div className="mn-switch" role="group" aria-label="选择工作台">
            {workspaces.map(([id, name, Icon]) => (
              <button key={id} aria-pressed={area === id} onClick={() => changeArea(id)}>
                <Icon size={17} />
                {name}
              </button>
            ))}
          </div>
          <div className="mn-actions">
            {(canWrite(me) || canAds) && (
              <button
                className="mn-book"
                aria-current={book ? 'page' : undefined}
                aria-label="知识库"
                onClick={() => {
                  if (!book) visit(bookRoute(active === 'review' && demo))
                }}
              >
                <IconBook2 size={18} />
                <span>知识库</span>
              </button>
            )}
            <div className="mn-who" ref={profile}>
              <button
                className="profile"
                aria-label={'切换身份 ' + me.name}
                onClick={() => toggle(!open)}
                aria-expanded={open}
              >
                <i>{me.name[0]}</i>
                <b>{me.name}</b>
                <IconChevronDown size={15} />
              </button>
              {open && (
                <div className="profile-menu">
                  <small>预览其他人的工作台</small>
                  {db.members
                    .filter((m) => m.rights.length)
                    .map((m) => (
                      <button key={m.id} onClick={() => switchUser(m)} aria-pressed={m.id === me.id}>
                        <i>{m.name[0]}</i>
                        <b>{m.name}</b>
                        <span>{roleLabel(m)}</span>
                        {m.id === me.id && <IconCheck size={15} />}
                      </button>
                    ))}
                  {manages(me) && (
                    <button
                      className="mn-setting"
                      onClick={() => {
                        toggle(false)
                        page('team')
                      }}
                    >
                      <IconSettings size={16} />
                      人员分工与发布账号
                    </button>
                  )}
                  {me.boss && reset && (
                    <button onClick={reset}>
                      <IconHistory size={16} />
                      恢复演示数据
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="mn-rail">
        <div className="mn-in">
          <div
            className="mn-pages"
            role="navigation"
            aria-label={area === 'ops' ? '运营投手菜单' : '拍剪菜单'}
          >
            {list.map(([id, name, Icon]) => (
              <button key={id} aria-current={active === id ? 'page' : undefined} onClick={() => page(id)}>
                <Icon size={16} />
                {name}
              </button>
            ))}
          </div>
          {area === 'ops' && canAds && (
            <a
              className="haitun-entry"
              href="https://www.ieh5.com/home/short-video/launch-data/launch-data"
              target="_blank"
              rel="noopener noreferrer"
            >
              海豚智投
              <IconArrowUpRight size={15} />
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
