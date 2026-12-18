import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assignCrew, provideRaw, receiveFootage, deliverBatch, canDeliver, ownerId,
  scheduleEdit, weekOf, milestones, attention, currentTask, publicationActors,
} from '../../shared/domain/schedule.mjs'

const shooter = { id: 's', role: 'shooter' }
const editor = { id: 'e1', role: 'editor' }
const other = { id: 'e2', role: 'editor' }
const boss = { id: 'b', role: 'boss', publishAccounts: ['test-account'] }
const link = 'https://example.invalid/s/raw 提取码：a3b8'
const slot = '2026-12-18T10:00'
const cut = '2026-12-18T12:00'
const due = '2026-12-18T15:00'
const card = assignCrew({ id: 'test-card' }, shooter, editor)

test('拍剪必须分岗，支持两名及以上剪辑，无默认接收人', () => {
  for (const member of [shooter, boss, undefined, { ...editor, id: shooter.id }])
    assert.throws(() => assignCrew(card, shooter, member))
  assert.throws(() => assignCrew(card, other, editor))
  for (const member of [editor, other, { ...editor, id: 'e3' }])
    assert.equal(assignCrew(card, shooter, member).editorId, member.id)
})

test('仅指定拍摄可交，指定剪辑按版本接收，老板与其他岗位均不能冒领', () => {
  for (const actor of [editor, other, boss, { ...shooter, id: 's2' }]) assert.throws(() => provideRaw(card, actor, link))
  for (const text of [link + ' ' + link, link.replace('https', 'http')]) assert.throws(() => provideRaw(card, shooter, text))
  const raw = provideRaw(card, shooter, link, '第二遍最好 a3b8')
  assert.equal(raw.share.passcode, 'a3b8')
  assert.equal(raw.share.cleanUrl, 'https://example.invalid/s/raw')
  assert.ok(!('rawNote' in raw))
  assert.match(raw.memo, /第二遍最好/)
  assert.doesNotMatch(raw.memo, /a3b8/)
  assert.equal(ownerId(raw), editor.id)
  assert.equal(canDeliver(raw, editor), false)
  for (const actor of [shooter, other, boss, { ...boss, id: editor.id }])
    assert.throws(() => receiveFootage(raw, actor, 1))
  const received = receiveFootage(raw, editor, 1)
  assert.equal(received.acceptedBy, editor.id)
  assert.equal(canDeliver(received, editor), true)
  assert.equal(canDeliver(received, shooter), false)
  assert.throws(() => receiveFootage(received, editor, 1))
  assert.throws(() => receiveFootage({ ...raw, canceled: true }, editor, 1))
})

test('退回补链回原拍摄，改链撤销旧接收并拒绝并发旧版本', () => {
  const raw = provideRaw(card, shooter, link, '用第3遍')
  const returned = receiveFootage(raw, editor, 1, '权限不足，密码 a3b8')
  assert.equal(returned.share, null)
  assert.doesNotMatch(returned.linkIssue, /a3b8/)
  assert.equal(ownerId(returned), shooter.id)
  assert.equal(attention(returned, slot), 'repair_link')
  assert.equal(currentTask(returned, slot), 'repair_link')
  assert.throws(() => receiveFootage(returned, editor, 1))
  assert.throws(() => provideRaw(returned, { ...shooter, id: 's2' }, link))
  const fixed = provideRaw(returned, shooter, link.replace('raw', 'fixed'))
  assert.equal(fixed.linkIssue, null)
  assert.equal(fixed.memo, '用第3遍')
  assert.equal(fixed.stage, 'receive')
  const received = receiveFootage(fixed, editor, 2)
  assert.equal(received.stage, 'edit')
  assert.ok(canDeliver(received, editor))
  const replaced = provideRaw(received, shooter, link)
  assert.equal(replaced.acceptedBy, null)
  assert.equal(replaced.stage, 'receive')
  assert.equal(canDeliver(replaced, editor), false)
  assert.throws(() => receiveFootage(replaced, editor, 2))
  assert.ok(canDeliver(receiveFootage(replaced, editor, 3), editor))
})

test('同场多片独立批量交接，跨组与重复片拒绝', () => {
  const a = { ...card, shootGroupId: 'g', speakerId: 'test-speaker', place: 'test-place', slot }
  const b = assignCrew({ ...a, id: 'test-card-b' }, shooter, other)
  const [one, two] = deliverBatch([a, b], shooter, link)
  assert.notEqual(one.share, two.share)
  assert.ok(canDeliver(receiveFootage(one, editor, 1), editor))
  assert.equal(canDeliver(two, other), false)
  assert.throws(() => receiveFootage(two, editor, 1))
  assert.ok(canDeliver(receiveFootage(two, other, 1), other))
  assert.throws(() => deliverBatch([a, a], shooter, link))
  assert.throws(() => deliverBatch([a, { ...b, place: 'other' }], shooter, link))
  assert.equal(a.stage, 'shoot')
})

test('剪辑只调整自己的开剪时间，交期与区间冲突严格校验', () => {
  const a = { ...card, slot }
  for (const actor of [shooter, editor, other]) assert.throws(() => scheduleEdit([], a, actor, cut, due))
  for (const time of ['2026-12-18T09:45', '2026-02-30T10:00', due])
    assert.throws(() => scheduleEdit([], a, boss, time, due))
  const scheduled = scheduleEdit([], a, boss, cut, due, 60)
  const b = { ...a, id: 'test-card-b' }
  assert.throws(() => scheduleEdit([scheduled], b, boss, cut, due), /conflict/)
  assert.throws(() => scheduleEdit([scheduled], b, boss, '2026-12-18T12:59', due), /conflict/)
  assert.equal(scheduleEdit([scheduled], b, boss, '2026-12-18T13:00', due).editorId, editor.id)
  assert.equal(scheduleEdit([scheduled], assignCrew(b, shooter, other), boss, cut, due).editorId, other.id)
  assert.throws(() => scheduleEdit([], scheduled, other, cut, due))
  const moved = scheduleEdit([scheduled], scheduled, editor, '2026-12-18T12:40', due)
  assert.equal(moved.scheduledBy, editor.id)
  assert.equal(moved.due, due)
  assert.equal(attention(moved, '2026-12-18T15:01'), 'overdue')
})

test('周日跨年、无排期和双平台发布保留独立事件', () => {
  assert.deepEqual(weekOf('2027-01-03'), ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'])
  assert.equal(weekOf('2027-01-03', 1)[0], '2027-01-04')
  assert.deepEqual(milestones(card), [])
  assert.equal(currentTask(card, slot), 'schedule')
  assert.equal(ownerId(card), shooter.id)
  assert.deepEqual(milestones(scheduleEdit([], card, boss, cut, due)).map(x => x.kind), ['edit', 'due'])
  const receipts = [{ at: cut, publisherId: boss.id }, { at: due, publisherId: editor.id }]
  assert.deepEqual(milestones({ ...card, stage: 'done', receipts }).map(x => x.by), [boss.id, editor.id])
})

test('到点才交原片，待接收时取消拍摄提醒', () => {
  const scheduled = { ...card, slot }
  assert.equal(currentTask(scheduled, '2026-12-18T09:59'), 'read_script')
  assert.equal(currentTask(scheduled, slot), 'provide_raw')
  assert.equal(attention(scheduled, slot), 'shoot_due')
  const raw = provideRaw(scheduled, shooter, link)
  assert.equal(currentTask(raw, slot), 'receive')
  assert.equal(attention(raw, slot), null)
})

test('初剪留在剪辑必办，精剪审片与交期转交老板，定稿再转发布人', () => {
  const rough = { ...card, stage: 'rough', reviewerId: boss.id, editSlot: cut, due }
  assert.equal(ownerId(rough), editor.id)
  assert.equal(currentTask(rough, slot), 'finish_edit')
  assert.equal(milestones(rough)[0].done, true)
  assert.equal(milestones(rough)[1].by, editor.id)
  const review = { ...rough, stage: 'review' }
  assert.equal(ownerId(review), boss.id)
  assert.deepEqual(milestones(review)[1], { kind: 'due', at: due, by: boss.id, done: false })
  assert.equal(ownerId({ ...review, stage: 'release', publisherId: other.id }), other.id)
  for (const stage of ['draft', 'done']) assert.equal(ownerId({ ...rough, stage }), null)
  assert.equal(ownerId({ ...rough, canceled: true }), null)
})

test('老板发布可本人填或授权运营、剪辑代填，实际发布人与代填人分离', () => {
  const task = { stage: 'release', accountId: 'test-account', publisherId: boss.id }
  assert.deepEqual(publicationActors(task, boss, boss), { publisherId: 'b', recordedBy: 'b' })
  for (const actor of [editor, { id: 'o', role: 'ops' }])
    assert.deepEqual(publicationActors(task, boss, { ...actor, recordAccounts: [task.accountId] }),
      { publisherId: boss.id, recordedBy: actor.id })
  for (const actor of [editor, { ...shooter, recordAccounts: [task.accountId] }])
    assert.throws(() => publicationActors(task, boss, actor))
  assert.throws(() => publicationActors(task, { ...boss, publishAccounts: [] }, boss))
  assert.throws(() => publicationActors(task, { ...boss, publishAccounts: 'test-account-extra' }, boss))
  assert.throws(() => publicationActors({ ...task, stage: 'review' }, boss, boss))
  assert.throws(() => publicationActors(task, { ...boss, id: 'other' }, boss))
})
