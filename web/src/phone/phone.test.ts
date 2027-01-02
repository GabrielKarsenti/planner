import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Item, RawEvent, State } from '../lib/types'
import { alerts, apply, picture, reader, type Prefs } from './rules'

const now = new Date(2026, 11, 29, 9, 0), today = '2026-12-29'
// Repeats only come round from the real today on, so the clock has to agree with `now`.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now }) })
afterAll(() => { vi.useRealTimers() })
const item = (id: string, x: Partial<Item> = {}): Item => ({ id, kind: 'plan', title: id, status: 'To do', area: 'Projects', project: 'Fan', day: '', time: '', minutes: 30, size: '', due: '', repeat: '', next: '', chat: '', notes: '', path: '', done: '', source: '', took: null, tookGuess: false, guessed: false, accepted: '', tab: 'Fan', ...x })
const event = (title: string, h: number, x: Partial<RawEvent> = {}): RawEvent => ({ id: title, title, start: new Date(2026, 11, 29, h).toISOString(), end: new Date(2026, 11, 29, h + 1).toISOString(), allDay: false, calendar: 'c', free: false, declined: false, place: '', ...x })
const state = (items: Item[], events: RawEvent[] = []) => ({ items, colors: { Fan: { color: '#123456', own: false } }, tabs: [], names: { courses: [], projects: [], students: [] }, settings: { dayStart: 8, dayEnd: 23, calendars: {} }, calendar: { status: 'ok', calendars: [{ id: 'c', title: 'Mine', source: '', extra: false, color: '' }], events } }) as unknown as State
const all: Prefs = { starts: true, lead: 0, suggested: false, brief: true, briefAt: '08:00', due: true, dueAt: '19:00' }
const plan = (s: State, t = now) => reader(s).plan(t)

test('a day has events, accepted tasks and suggested times in order', () => {
  const d = plan(state([item('set', { day: today, time: '14:00', accepted: 'yes' }), item('idea', { day: today })], [event('Class', 10)])).days[0]
  expect(d.rows.map(r => [r.title, r.kind, r.clock])).toEqual([['Class', 'event', '10 AM'], ['idea', 'hint', '11 AM'], ['set', 'plan', '2 PM']])
  expect([d.name, d.tasks, d.events, d.suggested, d.rows[2].color]).toEqual(['Today', 2, 1, 1, '#123456'])
  expect(d.rows[2].from).toBe(+new Date(2026, 11, 29, 14) / 1000)
})
test('a declined event is not in the day', () => expect(plan(state([], [event('No', 10, { declined: true })])).days[0].rows).toEqual([]))
test('what has no time waits in the same lists as on the Mac', () => {
  const p = plan(state([item('soon'), item('later', { status: 'Later' }), item('maybe', { status: 'Tentative' }), item('missed', { day: '2026-12-27', time: '09:00' })]))
  expect([p.soon, p.later, p.tentative].map(l => l.map(r => r.title))).toEqual([['missed', 'soon'], ['later'], ['maybe']])
  expect(p.soon[0].late).toBe(true)
})
test('changes show before the Mac has them', () => {
  const s = state([item('a', { day: today }), item('gym', { day: today, repeat: 'Daily' }), item('jan', { day: '2026-12-31', repeat: 'Monthly', due: '2026-12-31' })])
  const then = apply(s, [{ key: 'k', ops: [{ op: 'finish', id: 'a' }, { op: 'finish', id: 'gym' }, { op: 'finish', id: 'jan' }, { op: 'create', fields: { title: 'new', day: today } }] }], now).items
  expect(then.map(i => [i.id, i.status, i.day, i.due])).toEqual([['a', 'Done', today, ''], ['gym', 'To do', '2026-12-30', ''], ['jan', 'To do', '2027-01-31', '2027-01-31'], ['new/k-3', 'To do', today, '']])
  expect(apply(s, [{ key: 'k', ops: [{ op: 'delete', id: 'a' }, { op: 'update', id: 'gym', changes: { time: '10:00' } }] }]).items.map(i => i.time)).toEqual(['10:00', ''])
})
test('a finished task leaves the day and is counted', () => {
  const p = plan(apply(state([item('a', { day: today })]), [{ key: 'k', ops: [{ op: 'finish', id: 'a' }] }], now))
  expect([p.days[0].tasks, p.done.map(r => r.title)]).toEqual([0, ['a']])
})
test('the widgets get today at each moment it changes, then the next mornings', () => {
  const p = picture(reader(state([item('set', { day: today, time: '14:00', accepted: 'yes', notes: 'long' })], [event('Class', 10)])), all, now)
  const at = (h: number, d = 29) => +new Date(2026, 11, d, h) / 1000
  expect(p.plans.map(x => x.at)).toEqual([at(9), at(10), at(11), at(14), at(14) + 1800, at(0, 30), at(0, 31), at(24, 31)])
  expect(p.plans[0].days.map(d => d.rows.map(r => [r.title, r.notes]))).toEqual([[['Class', ''], ['set', '']], []])
  expect(p.reminders.some(r => r.item === 'set')).toBe(true)
})
test('reminders come only for accepted tasks, not events or suggestions', () => {
  const p = plan(state([item('set', { day: today, time: '14:00', accepted: 'yes' }), item('idea', { day: today })], [event('Class', 10)]))
  const starts = (x: Partial<Prefs>) => alerts(p, { ...all, brief: false, due: false, ...x }, now).map(a => [a.item, a.at, a.body])
  expect(starts({})).toEqual([['set', +new Date(2026, 11, 29, 14) / 1000, '2 PM to 2:30 PM · Fan']])
  expect(starts({ lead: 10 })[0]).toEqual(['set', +new Date(2026, 11, 29, 13, 50) / 1000, 'In 10 min, 2 PM to 2:30 PM · Fan'])
  expect(starts({ suggested: true }).map(a => a[0])).toEqual(['idea', 'set'])
  expect(starts({ starts: false })).toEqual([])
})
test('a repeating task can only be finished from its reminder', () => {
  const a = alerts(plan(state([item('gym', { day: today, time: '17:00', accepted: 'yes', repeat: 'Daily' })])), { ...all, brief: false }, now)
  expect(a.length).toBe(7); expect(new Set(a.map(x => x.kind))).toEqual(new Set(['repeat'])); expect(new Set(a.map(x => x.id)).size).toBe(7)
})
test('a task the Mac has not got yet reminds too, without buttons', () => {
  const s = apply(state([]), [{ key: 'k', ops: [{ op: 'create', fields: { title: 'call', day: today, time: '14:00', accepted: 'yes' } }, { op: 'create', fields: { title: 'form', due: '2026-12-31' } }] }], now)
  expect(alerts(plan(s), { ...all, brief: false }, now).map(a => [a.title, a.body.split('\n')[0], a.kind])).toEqual([['call', '2 PM to 2:30 PM · Personal', 'new'], ['Due tomorrow', 'form', 'new']])
})
test('a task past midnight reminds once', () => {
  const a = alerts(plan(state([item('launch', { day: today, time: '23:00', minutes: 180, accepted: 'yes' })])), { ...all, brief: false }, now)
  expect(a.map(x => [x.item, x.body])).toEqual([['launch', '11 PM to 2 AM · Fan']])
})
test('the morning summary and the deadline reminder', () => {
  const s = state([item('essay', { due: '2026-12-31' }), item('quiz', { due: '2026-12-31' }), item('form', { due: '2027-01-02', status: 'Later' })])
  const a = alerts(plan(s), all, now)
  expect(a.filter(x => x.id.startsWith('due')).map(x => [new Date(x.at * 1000).toString().slice(4, 21), x.title, x.body, x.kind])).toEqual([['Dec 30 2026 19:00', '2 things due tomorrow', 'essay and quiz', 'brief'], ['Jan 01 2027 19:00', 'Due tomorrow', 'form', 'due']])
  expect(a.some(x => x.id === `brief|${today}`)).toBe(false) // 8 AM has passed
  expect(a.find(x => x.id === 'brief|2026-12-31')!.body).toContain('Due today: essay and quiz.')
})
test('never more reminders than iOS keeps', () => {
  const many = Array.from({ length: 90 }, (_, n) => item(`t${n}`, { day: '2026-12-30', time: `${String(8 + (n % 12)).padStart(2, '0')}:00`, accepted: 'yes' }))
  expect(alerts(plan(state(many)), all, now).length).toBe(60)
})
test('the calendar gets places side by side, how full the day is, and deadlines', () => {
  const p = plan(state([item('a', { day: today, time: '14:00', minutes: 60, accepted: 'yes' }), item('b', { day: today, time: '16:00', minutes: 60, accepted: 'yes' }), item('ran', { day: today, time: '09:00', status: 'Done', done: today }), item('form', { due: today, status: 'Later' })], [event('Class', 14)]))
  const d = p.days[0], [a, c] = ['a', 'Class'].map(t => d.rows.find(r => r.title === t)!)
  expect([a.lanes, c.lanes, new Set([a.lane, c.lane]).size]).toEqual([2, 2, 2])
  expect(a.range).toBe('2 to 3 PM')
  expect(d.done.map(r => [r.title, r.kind, r.range])).toEqual([['ran', 'done', '9 to 9:30 AM']])
  expect(d.dues.map(r => r.title)).toEqual(['form'])
  expect(d.meets).toBeGreaterThan(0); expect(d.plans).toBeGreaterThan(0); expect(d.meets + d.plans).toBeLessThanOrEqual(1)
  expect(d.room).toMatch(/^\d+:\d\d (free|over)$|^Full$/)
  expect(p.hours[0]).toBeLessThanOrEqual(540); expect(p.hours[1]).toBeGreaterThanOrEqual(900)
})
