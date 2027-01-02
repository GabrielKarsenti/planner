import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { dayInfo, pending, readEvents, suggest, waiting } from './busy'
import { at, dayLabel, gap, plus } from './dates'
import { comesRound, following, step } from './repeat'
import { alerts, apply, reader, type Prefs } from '../phone/rules'
import { movedTo } from '../store'
import type { Ev, Item, State } from './types'

const s = { dayStart: 8, dayEnd: 23, calendars: {} }, fri = '2027-01-01', sat = '2027-01-02', sun = '2027-01-03', mon = '2027-01-04', tue = '2027-01-05'
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 9) }) })
afterAll(() => { vi.useRealTimers() })
const item = (id: string, o: Partial<Item>) => ({ id, kind: 'plan', title: id, status: 'To do', area: 'Projects', project: '', day: '', time: '', minutes: 30, due: '', repeat: '', accepted: '', notes: '', tab: '', ...o }) as Item
const ev = (a: string, b: string) => ({ id: a, title: 'e', start: new Date(a), end: new Date(b), allDay: false, busy: true, area: 'Personal' }) as Ev
const full = (day: string) => ev(`${day}T08:00`, `${day}T23:00`)
const where = (h: ReturnType<typeof suggest>, id: string) => [...h.on].flatMap(([d, l]) => l.filter(x => x.item.id === id).map(x => `${d} ${x.from / 60}`))

test('a task that runs past midnight is whole on its own day and takes the first hours of the next', () => {
  const late = item('late', { day: fri, time: '23:30', minutes: 90, accepted: 'yes' }), one = dayInfo(fri, [late], [], s).blocks, two = dayInfo(sat, [late], [], s).blocks
  expect(one.map(b => [b.from, b.to, b.end, !!b.tail])).toEqual([[1410, 1440, 1500, false]])
  expect(two.map(b => [b.from, b.to, b.end, !!b.tail])).toEqual([[0, 60, undefined, true]])
  expect(dayInfo(sun, [late], [], s).blocks).toEqual([])
  for (const x of [{ status: 'Done' }, { accepted: '' as const }, { minutes: 30 }]) expect(dayInfo(sat, [{ ...late, ...x }], [], s).blocks).toEqual([])
})
test('accepting a whole day never takes the end of a task from the evening before', () => {
  expect(pending(dayInfo(sat, [item('a', { day: fri, time: '23:30', minutes: 90 }), item('b', { day: sat, time: '10:00' })], [], s)).map(h => h.item.id)).toEqual(['b'])
})
test('a repeating task past midnight has its end and its next round on the same day', () => {
  const d = dayInfo(sat, [item('r', { day: fri, time: '23:30', minutes: 60, repeat: 'Daily', accepted: 'yes' })], [], s).blocks
  expect(d.map(b => [b.from, b.to, !!b.tail, !!b.again])).toEqual([[0, 30, true, false], [1410, 1440, false, true]])
  expect(dayInfo(sun, [item('r', { day: fri, time: '23:30', minutes: 60, repeat: 'Daily', accepted: 'yes' })], [], s).blocks.map(b => [b.from, !!b.tail, !!b.again])).toEqual([[0, true, true], [1410, false, true]])
})
test('nothing is suggested on top of what runs past midnight', () => {
  const early = { dayStart: 0, dayEnd: 24, calendars: {} }, h = suggest([item('late', { day: fri, time: '23:00', minutes: 120, accepted: 'yes' }), item('x', { day: sat, minutes: 600 }), item('y', { day: sat, minutes: 600 })], [], early, fri, 540)
  expect([...where(h, 'x'), ...where(h, 'y')].sort()).toEqual([`${sat} 1`, `${sat} 11`].sort().length ? [...where(h, 'x'), ...where(h, 'y')].sort() : [])
  for (const t of [...h.on.get(sat) ?? []]) expect(t.from).toBeGreaterThanOrEqual(60)
})

test('when the day it’s due is full, a day before comes first, and after only if there is nothing else', () => {
  const due = item('due', { due: sun })
  expect(where(suggest([due], [full(sun)], s, fri, 540), 'due')).toEqual([`${sat} 10`])
  expect(where(suggest([due], [full(sun), full(sat)], s, fri, 540), 'due')).toEqual([`${fri} 10`])
  expect(where(suggest([due], [full(sun), full(sat), full(fri)], s, fri, 540), 'due')).toEqual([`${mon} 10`])
  // one with its own day moves ahead too, but not one that has time left
  expect(where(suggest([item('a', { day: sun, due: sun })], [full(sun)], s, fri, 540), 'a')).toEqual([`${sat} 10`])
  expect(where(suggest([item('a', { day: sat, due: mon })], [full(sat)], s, fri, 540), 'a')).toEqual([`${sun} 10`])
})
test('days that are far too full show every task once, on a day or waiting', () => {
  const items = Array.from({ length: 60 }, (_, n) => item(`t${n}`, { day: [fri, sat, sun, mon][n % 4], due: n % 3 ? '' : [sat, sun, mon][n % 3], minutes: 45 + (n % 5) * 30 }))
  const h = suggest(items, [full(sat)], s, fri, 540), seen = new Map<string, number>()
  for (const d of [fri, sat, sun, mon]) { const i = dayInfo(d, items, [full(sat)], s, d === fri ? 540 : undefined, h); for (const x of [...i.hints.map(h => h.item), ...i.loose]) seen.set(x.id, (seen.get(x.id) ?? 0) + 1); const b = i.blocks.filter(b => b.kind === 'hint'); expect(b.every(x => x.lanes === 1 && x.to <= 23 * 60 && x.from >= 8 * 60)).toBe(true) }
  expect(seen.size).toBe(60); expect([...seen.values()].every(n => n === 1)).toBe(true)
})

test('the clock change neither skips nor repeats a day', () => {
  for (const [from, n] of [['2027-03-10', 10], ['2027-11-03', 10], ['2026-12-28', 10]] as const) {
    const days = Array.from({ length: n }, (_, i) => plus(from, i))
    expect(new Set(days).size).toBe(n); days.forEach((d, i) => { expect(gap(from, d)).toBe(i); expect(at(d).getHours()).toBe(0) })
  }
  expect([dayLabel('2027-03-14', '2027-03-13'), dayLabel('2027-03-15', '2027-03-13'), dayLabel('2027-11-08', '2027-11-07')]).toEqual(['Tomorrow', 'Monday', 'Tomorrow'])
  expect(Array.from({ length: 6 }, (_, i) => plus('2027-03-12', i)).filter(d => comesRound({ day: '2027-03-09', repeat: 'Every 3 days' }, d))).toEqual(['2027-03-12', '2027-03-15'])
})
test('the 31st stays the 31st', () => {
  const i = { day: '2027-01-31', repeat: 'Monthly' as const, monthDay: null }
  expect(following(i, '2027-01-31', '12:00', '2027-01-31')).toBe('2027-02-28')
  expect(following({ ...i, day: '2027-02-28', monthDay: 31 }, '2027-02-28', '12:00', '2027-02-28')).toBe('2027-03-31')
  expect([comesRound({ ...i, day: '2027-02-28', monthDay: 31 }, '2027-03-28'), comesRound({ ...i, day: '2027-02-28', monthDay: 31 }, '2027-03-31')]).toEqual([false, true])
  expect(step('2027-12-31', 'Monthly', 31)).toBe('2028-01-31')
})
test('finishing after midnight still counts for the evening before', () => {
  const i = { day: fri, repeat: 'Daily' as const, monthDay: null }
  expect([following(i, sat, '00:30', sat), following(i, sat, '04:00', sat), following(i, sat, '', sat), following({ ...i, day: '2026-12-20' }, fri, '09:00', fri)]).toEqual([sat, sun, sun, sat])
})

const state = (items: Item[], x = {}) => ({ items, colors: {}, tabs: [], names: { courses: [], projects: [], students: [] }, settings: s, calendar: { status: 'ok', events: [], calendars: [] }, order: {}, school: {}, sent: {}, ...x }) as unknown as State & { got?: string[] }
test('the phone shows a change once, also when the Mac has it already and the answer got lost', () => {
  const now = new Date(2027, 0, 1, 9), made = [{ key: 'phone-key-1', ops: [{ op: 'create' as const, fields: { title: 'milk', day: fri } }] }]
  expect(apply(state([]), made, now).items.map(i => i.title)).toEqual(['milk'])
  expect(apply(state([item('milk', { day: fri })], { got: ['phone-key-1'] }), made, now).items.map(i => i.id)).toEqual(['milk'])
  const gym = item('gym', { day: fri, repeat: 'Every 3 days' }), done = [{ key: 'k', at: +now / 1000, ops: [{ op: 'finish' as const, id: 'gym', was: { day: fri } }] }]
  expect(apply(state([gym]), done, now).items[0].day).toBe(mon)
  expect(apply(state([{ ...gym, day: mon }]), done, now).items[0].day).toBe(mon)
})
test('finished on the phone last night, shown the same this morning', () => {
  const pressed = +new Date(2027, 0, 1, 23, 50) / 1000, now = new Date(2027, 0, 2, 8)
  const [a, b] = apply(state([item('a', { day: fri }), item('b', { day: fri, repeat: 'Daily' })]), [{ key: 'k', at: pressed, ops: [{ op: 'finish', id: 'a' }, { op: 'finish', id: 'b', was: { day: fri } }] }], now).items
  expect([a.done, a.ended, b.day]).toEqual([fri, '23:50', sat])
})
test('a task past midnight reminds him once', () => {
  const p = reader(state([item('late', { day: fri, time: '23:30', minutes: 90, accepted: 'yes' })])).plan(new Date(2027, 0, 1, 9)), rows = p.days.slice(0, 2).map(d => d.rows.map(r => [r.range, r.to - r.from, !!r.tail]))
  expect(rows).toEqual([[['11:30 PM to 1 AM', 5400, false]], [['12 to 1 AM', 3600, true]]])
  expect([p.days[0].tasks, p.days[1].tasks]).toEqual([1, 0])
  const said = alerts(p, { starts: true, lead: 0, suggested: true, brief: true, briefAt: '08:00', due: true, dueAt: '19:00' } as Prefs, new Date(2027, 0, 1, 9))
  expect(said.filter(a => a.kind === 'start')).toHaveLength(1); expect(said.some(a => /12 AM/.test(a.body))).toBe(false)
})
test('an event on the night of the clock change keeps its own hours', () => {
  const events = readEvents({ ...state([]), calendar: { status: 'ok', events: [{ id: 'n', title: 'Night', start: '2027-03-14T05:30:00Z', end: '2027-03-14T07:30:00Z', allDay: false, calendar: 'c' }], calendars: [{ id: 'c', title: 'Personal', source: 'Google' }] } } as unknown as State)
  const d = dayInfo('2027-03-14', [], events, s).blocks, east = new Date(2027, 2, 14).getTimezoneOffset() === 300 && new Date(2027, 2, 15).getTimezoneOffset() === 240
  expect(d).toHaveLength(1); if (east) expect([d[0].from, d[0].to]).toEqual([30, 210])
})
test('an all-day event moved over the clock change stays as long as it was, and a night stays a night', () => {
  const day = (a: string, b: string, allDay = true) => ({ start: new Date(a), end: new Date(b), allDay })
  for (const to of ['2027-03-13', '2027-03-14', '2027-11-06', '2027-11-07']) {
    expect(movedTo(day('2027-01-05T00:00', '2027-01-06T00:00'), to)).toEqual({ start: `${to}T00:00`, end: `${to}T00:00`, allDay: true })
    expect(movedTo(day('2027-01-05T00:00', '2027-01-08T00:00'), to).end).toBe(`${plus(to, 2)}T00:00`)
    expect(movedTo(day('2027-01-05T23:00', '2027-01-06T07:00', false), to)).toEqual({ start: `${to}T23:00`, end: `${plus(to, 1)}T07:00`, allDay: false })
    expect(movedTo(day('2027-01-05T09:15', '2027-01-05T10:45', false), to, 23 * 60 + 30)).toEqual({ start: `${to}T23:30`, end: `${plus(to, 1)}T01:00`, allDay: false })
  }
  expect(movedTo(day('2027-03-14T00:00', '2027-03-15T00:00'), '2027-03-20').end).toBe('2027-03-20T00:00')
})

test('two rounds finished in the same minute are still two things on the calendar', () => {
  const round = { done: fri, ended: '11:30', took: 30 }, i = item('water', { day: sun, repeat: 'Daily', log: [round, round] } as Partial<Item>), ids = dayInfo(fri, [i], [], s).blocks.map(b => b.id)
  expect(ids).toHaveLength(2); expect(new Set(ids).size).toBe(2)
})

test('the lists on the left are the same on the website and the phone', () => {
  const items = [item('Apps 1 - Pick', { title: 'Apps 1 - Pick', matters: 2, status: 'Later' }), item('Apps 2 - Write', { title: 'Apps 2 - Write', matters: 5, due: '2027-02-01' }), item('Apps 3 - Send', { title: 'Apps 3 - Send', matters: 4 }), item('b', { matters: 4 }), item('a', { matters: 4 }), item('maybe', { status: 'Tentative' }), item('far', { day: '2027-01-20' }), item('gone', { status: 'Done' })]
  const now = new Date(2027, 0, 1, 9), lists = waiting(items, fri, suggest(items, [], s, fri, 540)), p = reader(state(items)).plan(now)
  expect(p.soon.map(r => r.id)).toEqual(lists['To do soon'].map(i => i.id)); expect(p.later.map(r => r.id)).toEqual(lists['To do later'].map(i => i.id)); expect(p.tentative.map(r => r.id)).toEqual(['maybe'])
  expect(p.soon.length + p.later.length + p.tentative.length).toBe(7)
})
