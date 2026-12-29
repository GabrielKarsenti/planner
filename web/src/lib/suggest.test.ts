import { expect, test } from 'vitest'
import { dayInfo, listOf, planned, soonest, suggest, inOrder, pending } from './busy'
import type { Ev, Item } from './types'
const s = { dayStart: 8, dayEnd: 23, calendars: {} }, mon = '2026-12-28', tue = '2026-12-29'
const item = (id: string, o: Partial<Item>) => ({ id, kind: 'plan', title: id, status: 'To do', area: 'Projects', day: '', time: '', minutes: 30, due: '', repeat: '', ...o }) as Item
const ev = (a: string, b: string) => ({ id: a, title: 'e', start: new Date(a), end: new Date(b), allDay: false, busy: true, area: 'Personal' }) as Ev
const where = (h: ReturnType<typeof suggest>, id: string) => [...h.on].flatMap(([d, l]) => l.filter(x => x.item.id === id).map(x => [d, x.from / 60]))
test('tonight fills from now, soonest deadline first, and the rest moves on', () => {
  const items = [item('site', { day: mon, minutes: 45 }), item('proof', { day: mon, due: '2026-12-31', minutes: 20 }), item('pillow', { due: mon, minutes: 15 }), item('big', { day: mon, due: tue, minutes: 240 }), item('clip', { day: mon, minutes: 5 })]
  const h = suggest(items, [], s, mon, 20 * 60 + 52)
  expect(where(h, 'pillow')).toEqual([[mon, 21]])
  expect(where(h, 'proof')).toEqual([[mon, 21.5]])
  expect(where(h, 'big')).toEqual([[tue, 10]])
  const all = items.flatMap(i => where(h, i.id)); expect(all).toHaveLength(5); expect(new Set(all.map(String)).size).toBe(5)
  const info = dayInfo(mon, items, [], s, 20 * 60 + 52, h)
  expect([info.over, info.loose.length]).toEqual([0, 0])
})
test('suggestions never overlap events, timed plans or each other', () => {
  const items = [item('a', { day: tue, minutes: 90 }), item('b', { day: tue, minutes: 60 }), item('c', { day: tue, time: '12:00', minutes: 60 })], h = suggest(items, [ev(`${tue}T10:30`, `${tue}T11:00`)], s, mon, 600)
  const b = dayInfo(tue, items, [ev(`${tue}T10:30`, `${tue}T11:00`)], s, undefined, h).blocks
  expect(b).toHaveLength(4); expect(b.every(x => x.lanes === 1)).toBe(true)
})
test('gym comes round in the late afternoon and rest days stay at the top', () => {
  const items = [item('Gym - Upper', { area: 'Lifestyle', day: tue, repeat: 'Every 3 days', minutes: 75 }), item('Gym - Rest', { area: 'Lifestyle', day: tue, minutes: 5 })], h = suggest(items, [], s, mon, 600, 5)
  expect(where(h, 'Gym - Upper')).toEqual([[tue, 17], ['2027-01-01', 17]])
  expect(dayInfo(tue, items, [], s, undefined, h).loose.map(i => i.id)).toEqual(['Gym - Rest'])
})
test('a past plan is suggested today, and one with no room stays where it was', () => {
  expect(where(suggest([item('old', { day: '2026-12-20' })], [], s, mon, 600), 'old')).toEqual([[mon, 10]])
  const huge = item('huge', { day: tue, minutes: 1000 }), h = suggest([huge], [], s, mon, 600)
  expect(dayInfo(tue, [huge], [], s, undefined, h).loose).toHaveLength(1)
})

test('a typed time waits to be accepted, and only then is it a plan', () => {
  const info = (o: Partial<Item>) => dayInfo(tue, [item('a', { day: tue, time: '12:00', ...o })], [], s).blocks[0].kind
  expect([info({}), info({ accepted: 'yes' }), info({ status: 'Done' })]).toEqual(['hint', 'plan', 'plan'])
  expect(pending(dayInfo(tue, [item('a', { day: tue, time: '12:00' }), item('b', { day: tue, time: '13:00', accepted: 'yes' })], [], s)).map(h => [h.item.id, h.from])).toEqual([['a', 720]])
})
test('lists run by time, deadline and weight, with the steps of a job in order', () => {
  const list = [item('small', { matters: 1 }), item('Fan 2 - Test', { matters: 5 }), item('Fan 10 - Write', { due: mon }), item('Fan 1 - Build', { matters: 2 }), item('big', { matters: 4 }), item('gym', { time: '17:00' }), item('form', { due: tue })]
  expect(inOrder(list).map(i => i.id)).toEqual(['gym', 'Fan 1 - Build', 'form', 'Fan 2 - Test', 'Fan 10 - Write', 'big', 'small'])
})

test('only today and the next three days are planned, and the rest waits in the three lists', () => {
  const items = [item('near', { day: '2026-12-31' }), item('far', { day: '2027-01-01' }), item('month', { day: '2027-01-20' }), item('none', {}), item('due', { due: '2026-12-31' }), item('dueLater', { due: '2027-01-08' }),
    item('later', { status: 'Later', day: tue, due: tue }), item('becky', { status: 'Tentative', day: tue, time: '09:00', due: tue }), item('typed', { day: '2027-01-05', time: '09:00' }), item('old', { day: '2026-12-20', minutes: 2000 })]
  const h = suggest(items, [], s, mon, 600), lists = Object.fromEntries(items.map(i => [i.id, planned(i, mon, h) ? 'calendar' : listOf(i, mon)]))
  expect(lists).toEqual({ near: 'calendar', far: 'To do soon', month: 'To do later', none: 'To do soon', due: 'calendar', dueLater: 'To do soon', later: 'To do later', becky: 'Tentative', typed: 'calendar', old: 'To do soon' })
  const info = (d: string) => dayInfo(d, items, [], s, undefined, h)
  expect(info(tue).blocks.concat().map(b => b.id)).toEqual([]); expect(info(tue).loose).toEqual([])
  expect(info('2027-01-01').loose).toEqual([]); expect(info('2027-01-20').loose).toEqual([])
  expect(info('2027-01-05').blocks.map(b => b.id)).toEqual(['typed'])
})
test('a new plan gets an open day soon, or none', () => {
  expect(soonest(mon, '', d => (d === '2026-12-30' ? 300 : 60))).toBe('2026-12-30')
  expect([soonest(mon, '', () => 0), soonest(mon, '2027-02-01', () => 0), soonest(mon, tue, () => 0)]).toEqual(['', '', tue])
})
