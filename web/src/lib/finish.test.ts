import { describe, expect, it } from 'vitest'
import { between, dayInfo, inTime } from './busy'
import { iso, plus } from './dates'
import type { Item, Settings } from './types'

const s = { dayStart: 8, dayEnd: 23 } as Settings, today = iso(new Date())
const item = (o: Partial<Item>) => ({ id: 'a', kind: 'plan', title: 'a', status: 'To do', area: 'Lifestyle', project: '', day: today, time: '', minutes: 60, due: '', done: '', repeat: '', took: null, accepted: '', ...o }) as Item
const seen = (day: string, ...items: Item[]) => inTime(dayInfo(day, items, [], s).blocks).map(b => [b.from / 60, b.to / 60, b.kind])

describe('finished things sit where they ended', () => {
  const done = { status: 'Done', done: today, ended: '17:00', time: '18:15' }
  it('goes back from the end by what was planned, or by how long it took', () => {
    expect(seen(today, item(done))).toEqual([[16, 17, 'plan']])
    expect(seen(today, item({ ...done, took: 90 }))).toEqual([[15.5, 17, 'plan']])
    expect(seen(today, item({ ...done, ended: '00:30' }))).toEqual([[0, 0.5, 'plan']])
  })
  it('moves to the day it was done, and keeps the old place without an end', () => {
    const late = item({ ...done, day: plus(today, -2) })
    expect(seen(today, late)).toHaveLength(1); expect(seen(plus(today, -2), late)).toHaveLength(0)
    expect(seen(today, item({ ...done, ended: '' }))).toEqual([[18.25, 19.25, 'plan']])
  })
  it('shows a repeating plan’s round without using up the day', () => {
    const gym = item({ day: plus(today, 3), time: '18:15', accepted: 'yes', repeat: 'Every 3 days', log: [{ done: today, ended: '17:00', took: 60 }] }), info = dayInfo(today, [gym], [], s)
    expect(info.blocks.map(b => [b.from, b.to, !!b.round])).toEqual([[960, 1020, true]]); expect(info.used).toBe(0)
    expect(seen(plus(today, 3), gym)).toEqual([[18.25, 19.5 - 0.25, 'plan']])
  })
})

describe('dropping between two rows', () => {
  const at = (a: number, b: number, loose = false) => ({ from: a, to: b, loose })
  it('starts when the one above ends', () => expect(between(at(600, 647), at(780, 840), 30, 480)).toBe(660))
  it('ends when the one below starts, at the top of the list', () => expect(between(null, at(600, 660), 45, 480)).toBe(555))
  it('stays between them without enough room', () => {
    expect(between(at(600, 660), at(660, 720), 30, 480)).toBe(630)
    const m = between(at(600, 720), at(630, 660), 30, 480); expect(m).toBeGreaterThan(600); expect(m).toBeLessThan(630)
    expect(between(at(600, 602), at(605, 660), 30, 480)).toBe(602)
  })
  it('never plans in the past, unless the row below is there', () => {
    expect(between(at(600, 660), null, 30, 480, 1000)).toBe(1005); expect(between(null, null, 30, 480, 1000)).toBe(1005)
    expect(between(at(600, 660), at(700, 720), 30, 480, 1000)).toBe(660)
  })
  it('takes a suggestion’s place, and starts an empty day at its beginning', () => { expect(between(at(600, 660), at(700, 730, true), 30, 480)).toBe(660); expect(between(null, at(700, 730, true), 30, 480)).toBe(700); expect(between(null, null, 30, 480)).toBe(480) })
  it('stays inside the day', () => expect(between(at(1380, 1440), null, 30, 480)).toBe(1425))
})
