import { expect, test } from 'vitest'
import { change, edits, fill, fromItem, NOTHING, type Row } from './compose'
import type { Item } from './types'
const mon = '2026-12-28', tue = '2026-12-29', fri = '2027-01-01', open = () => '2026-12-31'
const row = (title: string, o: Partial<Row> = {}): Row => ({ title, area: 'Personal', project: '', day: '', time: '', minutes: 30, due: '', repeat: '', notes: '', picked: false, ...o })
const item = (o: Partial<Item>) => ({ id: 'x', kind: 'open', title: 'Old', area: 'Projects', project: 'Swoop', day: '', time: '', minutes: 20, due: '', repeat: '', status: 'Needs me', next: '', ...o }) as Item
test('picks fill the gaps and the words win', () => {
  const r = fill([row('a'), row('b', { day: fri, time: '15:00' })], { ...NOTHING, day: tue, due: fri, place: 'Projects|Swoop' }, mon, open)
  expect(r.map(x => [x.day, x.time, x.due, x.area, x.project])).toEqual([[tue, '', fri, 'Projects', 'Swoop'], [fri, '15:00', fri, 'Projects', 'Swoop']])
})
test('one start time runs the tasks one after another, never past midnight', () => {
  expect(fill([row('a', { minutes: 45 }), row('b'), row('c')], { ...NOTHING, time: '16:00' }, mon, open).map(x => [x.day, x.time])).toEqual([[mon, '16:00'], [mon, '16:45'], [mon, '17:15']])
  expect(fill([row('a', { minutes: 60 }), row('b')], { ...NOTHING, day: tue, time: '23:30' }, mon, open).map(x => x.time)).toEqual(['23:30', ''])
})
test('a time needs a real day', () => {
  expect(fill([row('a')], { ...NOTHING, day: 'This week', time: '16:00' }, mon, open)[0].time).toBe('')
  expect(change([row('a')], () => true, { time: '16:00' }, mon)[0].day).toBe(mon)
})
test('a task you already had keeps its place and saves only what changed', () => {
  const r = fill([fromItem(item({}))], { ...NOTHING, day: tue, place: 'Classes|' }, mon, open)[0]
  expect(r.project).toBe('Swoop'); expect(edits(r)).toEqual({ day: tue })
  expect(edits(fill([fromItem(item({}))], NOTHING, mon, open)[0])).toEqual({ day: '2026-12-31' })
  expect(edits(fill([fromItem(item({ day: fri }))], NOTHING, mon, open)[0])).toBeNull()
})
test('checking changes only the chosen rows', () => {
  const r = change([row('a', { day: fri, time: '10:00' }), row('b')], n => n === 0, { day: tue }, mon)
  expect(r.map(x => [x.day, x.time])).toEqual([[tue, '10:00'], ['', '']])
  expect(change(r, () => true, { day: 'This week' }, mon)[0].time).toBe('')
})
