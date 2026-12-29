import { describe, expect, it } from 'vitest'
import { cardsIn, columnOf, placeBetween, statusFor } from './board'
import { dayInfo, eventKey, lightest, nextUp, readEvents } from './busy'
import { forClaude } from './sent'
import { clock, dayLabel, dueLabel, long, nearby, readLength, readTime, roughly, short } from './dates'
import { checkModel, quickAdd, resolve, splitRough } from './parse'
import type { Ev, Item, State } from './types'

const names = { courses: ['COMPSCI 110', 'ENGR 110', 'ENGR 130L', 'MATH 120', 'MATH 140'], projects: ['Noctal', 'Swoop', 'Model Rocket', 'Weather Station'], students: ['Jordan', 'Riley'] }
const ref = new Date(2026, 11, 27, 16, 0) // Sunday, December 27, 2026
const r = (s: string, h = {}) => resolve(s, ref, names, h)[0]

describe('plain text', () => {
  const cases: [string, Partial<ReturnType<typeof r>>][] = [
    ['math 120 problem set due friday', { title: 'MATH 120 problem set', due: '2027-01-01', day: '', area: 'Classes', project: 'MATH 120' }],
    ['call mom tomorrow at 6', { title: 'Call mom', day: '2026-12-28', time: '18:00', area: 'Personal' }],
    ['prep for jordans lesson thursday', { title: 'Prep for jordans lesson', day: '2026-12-31', area: 'Tutoring' }],
    ['pick up my prescription sometime this week', { title: 'Pick up my prescription', day: 'This week' }],
    ['gym every monday at 7am', { title: 'Gym', day: '2026-12-28', time: '07:00', repeat: 'Weekly' }],
    ['finish swoop demo video by jan 3 2h', { title: 'Finish swoop demo video', due: '2027-01-03', minutes: 120, project: 'Swoop', area: 'Projects' }],
    ['apply to spacex internship before the 10th', { title: 'Apply to spacex internship', due: '2027-01-09', area: 'Internships' }],
    ['dinner with Sam on Friday from 7 to 9pm', { title: 'Dinner with Sam', day: '2027-01-01', time: '19:00', minutes: 120 }],
    ['take vitamins every day', { title: 'Take vitamins', day: '2026-12-27', repeat: 'Daily' }],
    ['pay rent monthly on the 1st', { title: 'Pay rent', day: '2027-01-01', repeat: 'Monthly' }],
    ['read chapters 3-5 for engr 110', { title: 'Read chapters 3-5 for ENGR 110', day: '', project: 'ENGR 110' }],
    ['problem set 9 friday', { title: 'Problem set 9', day: '2027-01-01', area: 'Classes' }],
    ['cs 110 project due monday at 11:59pm', { title: 'Cs 110 project', due: '2026-12-28', notes: 'Due at 11:59 PM', project: 'COMPSCI 110', time: '' }],
    ['buy a new charger', { title: 'Buy a new charger', day: '', due: '' }],
    ['dentist jan 14 at 2:30', { title: 'Dentist', day: '2027-01-14', time: '14:30' }],
    ['I may visit grandma', { title: 'I may visit grandma', day: '' }],
    ['call the bank in 2 hours', { title: 'Call the bank', day: '2026-12-27', time: '18:00', minutes: null }],
    ['run for 45 minutes tonight', { title: 'Run', day: '2026-12-27', minutes: 45, time: '' }],
    ['call the bank 2pm 20m', { title: 'Call the bank', time: '14:00', minutes: 20 }],
    ['pack for the flight next week', { title: 'Pack for the flight', day: '2026-12-28' }],
    ['write essay for an hour and a half on saturday morning', { title: 'Write essay', day: '2027-01-02', minutes: 90, time: '' }],
  ]
  it.each(cases)('%s', (s, want) => expect(r(s)).toMatchObject(want))
  it('makes one plan for each weekday', () => expect(resolve('gym every mon, wed and friday at 7am', ref, names).map(d => [d.title, d.day, d.time])).toEqual([['Gym', '2026-12-28', '07:00'], ['Gym', '2026-12-30', '07:00'], ['Gym', '2027-01-01', '07:00']]))
  it('uses the model for the area when words alone do not say', () => { expect(r('talk to Dr. Lee about grades', { area: 'Classes', minutes: 22 })).toMatchObject({ area: 'Classes', minutes: 20 }) })
  it('starts a new plan at a comma when both sides say when', () => {
    expect(splitRough('dentist Jan 8 at 3pm, econ reading for an hour on wednesday, email Sam by friday')).toEqual(['dentist Jan 8 at 3pm', 'econ reading for an hour on wednesday', 'email Sam by friday'])
    expect(splitRough('dinner with Sam friday, 7pm')).toHaveLength(1)
    expect(splitRough('buy milk, eggs and bread on friday')).toHaveLength(1)
    expect(splitRough('gym monday, tuesday and thursday')).toHaveLength(1)
  })
  it('splits roughly', () => expect(splitRough('call mom tomorrow, math homework friday; buy milk, eggs and bread\n- gym at 7')).toEqual(['call mom tomorrow', 'math homework friday', 'buy milk, eggs, bread', 'gym at 7']))
  it('drops made-up plans and restores missed ones', () => expect(checkModel('call mom tomorrow; buy milk', [{ words: 'call mom tomorrow', area: 'Personal', minutes: 10 }, { words: 'visit the dentist', area: 'Personal', minutes: 10 }]).map(i => i.words)).toEqual(['call mom tomorrow', 'buy milk']))
})

const item = (o: Partial<Item>): Item => ({ id: 'plan/x.md', kind: 'plan', title: 'x', status: 'To do', area: 'Personal', project: '', day: '2026-12-28', time: '', minutes: 60, size: '', due: '', accepted: '', repeat: '', next: '', chat: '', notes: '', path: '', done: '', source: '', took: null, tookGuess: false, guessed: false, tab: '', ...o })
const ev = (a: string, b: string, o: Partial<Ev> = {}): Ev => ({ id: a, title: 'e', start: new Date(`2026-12-28T${a}`), end: new Date(`2026-12-28T${b}`), allDay: false, busy: true, area: 'Personal', hue: 'Other events', key: `event:${a}`, place: '', calendar: '', ...o })
const s = { dayStart: 8, dayEnd: 20, calendars: {} }
describe('how busy a day is', () => {
  it('counts overlapping events once', () => expect(dayInfo('2026-12-28', [], [ev('10:00', '12:00'), ev('11:00', '13:00')], s).open).toBe(720 - 180))
  it('ignores free events and early hours', () => expect(dayInfo('2026-12-28', [], [ev('06:00', '09:00'), ev('10:00', '12:00', { busy: false })], s).open).toBe(720 - 60))
  it('counts plans and skips finished ones', () => expect(dayInfo('2026-12-28', [item({}), item({ time: '10:00' }), item({ status: 'Done' }), item({ minutes: null })], [], s).open).toBe(720 - 150))
  it('says how far over a day is', () => expect(dayInfo('2026-12-28', [item({ minutes: 480 }), item({ minutes: 300 })], [], s)).toMatchObject({ open: 0, over: 60 }))
  it('puts overlapping blocks side by side', () => expect(dayInfo('2026-12-28', [], [ev('10:00', '12:00'), ev('11:00', '13:00'), ev('14:00', '15:00')], s).blocks.map(b => [b.lane, b.lanes])).toEqual([[0, 2], [1, 2], [0, 1]]))
  it('handles an event that runs past midnight', () => expect(dayInfo('2026-12-29', [], [{ ...ev('22:00', '23:00'), end: new Date('2026-12-29T09:00') }], s).open).toBe(720 - 60))
  it('keeps finished plans on the calendar without counting their time', () => { const i = dayInfo('2026-12-28', [item({ time: '10:00', status: 'Done' })], [], s); expect([i.blocks.length, i.open]).toEqual([1, 720]) })
  it('picks the lightest day before a deadline', () => expect(lightest('2026-12-27', '2026-12-31', d => ({ '2026-12-27': 100, '2026-12-28': 300, '2026-12-29': 600, '2026-12-30': 610, '2026-12-31': 900 })[d]!)).toBe('2026-12-29'))
  it('leaves availability calendars out', () => {
    const st = { colors: {}, calendar: { calendars: [{ id: '1', title: 'Tutoring Availibity', source: '', extra: false, color: '' }, { id: '2', title: 'Me', source: '', extra: false, color: '' }], events: ['1', '2'].map(c => ({ id: c, title: 'Jordan tutoring', start: '2026-12-28T10:00:00Z', end: '2026-12-28T11:00:00Z', allDay: false, calendar: c, free: false, declined: false, place: '' })) }, tabs: [], settings: s, names } as unknown as State
    expect(readEvents(st).map(e => [e.id, e.busy, e.area])).toEqual([['2', true, 'Tutoring']])
  })
})
describe('words', () => {
  it('names days', () => expect(['2026-12-27', '2026-12-28', '2026-12-31', '2027-01-03', ''].map(d => dayLabel(d, '2026-12-27'))).toEqual(['Today', 'Tomorrow', 'Thursday', 'Sun, Jan 3', 'No day']))
  it('names deadlines', () => expect([dueLabel('2026-12-28', '2026-12-27'), dueLabel('2026-12-20', '2026-12-27')]).toEqual(['Due tomorrow', 'Was due Dec 20']))
  it('writes times', () => expect([clock('00:05'), clock('12:00'), clock('18:30'), long(90), roughly(330), roughly(40), roughly(612)]).toEqual(['12:05 AM', '12 PM', '6:30 PM', '1 h 30 min', '5½ h', '40 min', '10 h']))
})

describe('typed times and sure areas', () => {
  it('reads the ways people type a time', () => {
    expect(['6', '6:30', '6pm', '9', '12', '18:30', '7 am', 'noon', '', '06:00', '730p'].map(readTime)).toEqual(['18:00', '18:30', '18:00', '09:00', '12:00', '18:30', '07:00', '12:00', '', '06:00', '19:30'])
    expect(['soon', '25', '13pm', '6:75'].map(readTime)).toEqual([null, null, null, null])
  })
  it('keeps a clear area even when the model disagrees', () => {
    const n = { courses: [], projects: [], students: ['Riley'] }
    expect(resolve('finish the garmin cover letter', new Date(2026, 11, 27), n, { area: 'Projects' })[0].area).toBe('Internships')
    expect(resolve("prep for riley's lesson", new Date(2026, 11, 27), n, { area: 'Projects' })[0]).toMatchObject({ area: 'Tutoring', title: 'Prep for Riley’s lesson'.replace('’', "'") })
  })
})

describe('typing into a day', () => {
  const ref = new Date(2026, 11, 28, 10), names = { courses: ['MATH 120'], projects: ['Swoop'], students: [] }, one = (t: string, to: object) => quickAdd(t, ref, names, to)[0]
  it('keeps it on that day', () => expect(one('gym at 6 for 1 hour', { day: '2026-12-31' })).toMatchObject({ day: '2026-12-31', time: '18:00', minutes: 60, title: 'Gym' }))
  it('follows a day that was named', () => { expect(one('gym tomorrow', { day: '2026-12-31' }).day).toBe('2026-12-29'); expect(one('gym today', { day: '2026-12-31' }).day).toBe('2026-12-28') })
  it('keeps the area it was typed into', () => expect(one('MATH 120 problem set due Friday', { area: 'Classes' })).toMatchObject({ area: 'Classes', project: 'MATH 120', due: '2027-01-01', day: '' }))
  it('drops a project from another area', () => expect(one('Swoop demo', { area: 'Personal' })).toMatchObject({ area: 'Personal', project: '' }))
  it('allows any day this week', () => expect(one('laundry', { day: 'This week' }).day).toBe('This week'))
})

describe('boards', () => {
  const card = (id: string, status: string, c: Partial<Item> = {}) => ({ id, kind: 'plan', title: id, status, due: '', done: '', ...c }) as Item
  it('puts Open Work that needs him beside his own to-dos', () => {
    expect(columnOf({ status: 'Needs me' })).toBe('To do')
    expect(statusFor({ kind: 'open' }, 'To do')).toBe('Needs me')
    expect(statusFor({ kind: 'plan' }, 'To do')).toBe('To do')
  })
  it('keeps placed cards in order', () => {
    const all = [card('new', 'To do', { due: '2026-12-30' }), card('a', 'To do'), card('b', 'Needs me'), card('x', 'Later')]
    expect(cardsIn(all, 'To do', { 'To do': ['b', 'gone', 'a'] }).map(i => i.id)).toEqual(['new', 'b', 'a'])
    expect(cardsIn(all, 'To do', {}).map(i => i.id)).toEqual(['new', 'a', 'b'])
  })
  it('puts a new assignment ahead of whatever is due later', () => {
    const all = [card('fri', 'To do', { due: '2027-01-01' }), card('tue', 'To do', { due: '2027-01-05' }), card('mon', 'To do', { due: '2027-01-04' }), card('none', 'To do'), card('z', 'To do')]
    expect(cardsIn(all, 'To do', { 'To do': ['fri', 'tue', 'none'] }).map(i => i.id)).toEqual(['fri', 'mon', 'tue', 'none', 'z'])
  })
  it('drops a card between two others without moving cards from other tabs', () => {
    expect(placeBetween(['a', 'hidden', 'b', 'c'], 'c', 'b', 'a')).toEqual(['a', 'hidden', 'c', 'b'])
    expect(placeBetween(['a', 'hidden'], 'n', undefined, 'a')).toEqual(['a', 'n', 'hidden'])
    expect(placeBetween([], 'n')).toEqual(['n'])
  })
})

describe('time taken', () => {
  it('reads typed lengths', () => { for (const [t, m] of [['45', 45], ['45m', 45], ['2h', 120], ['1.5h', 90], ['1h 20m', 80], ['1h20', 80], ['1:20', 80], ['about 2 hours', 120], ['.5', 30], ['0', null], ['soon', null]] as const) expect(readLength(t), t).toBe(m) })
  it('writes them short', () => expect([5, 60, 80, 600].map(short)).toEqual(['5m', '1h', '1h 20m', '10h']))
  it('offers lengths around the plan', () => { expect(nearby(60)).toEqual([30, 60, 90, 120]); expect(nearby(5)).toEqual([5, 10]); expect(nearby(480)).toEqual([240, 480, 720, 960]) })
})

describe('events he answered or colored', () => {
  const raw = (o: Partial<State['calendar']['events'][number]>) => ({ id: 'A/1767000000', title: 'Meeting', start: '2026-12-28T15:00:00Z', end: '2026-12-28T16:00:00Z', allDay: false, calendar: 'c', free: false, declined: false, place: '', ...o })
  const read = (e: Parameters<typeof raw>[0], colors: State['colors'] = {}) => readEvents({ colors, calendar: { status: 'ok', calendars: [{ id: 'c', title: 'Work', source: '', extra: false, color: '' }], events: [raw(e)] }, settings: { dayStart: 8, dayEnd: 20, calendars: {} }, names: { courses: [], projects: [], students: [] }, tabs: [] } as unknown as State)[0]
  it('keeps one he said no to, without taking up time', () => expect(read({ declined: true })).toMatchObject({ busy: false, declined: true }))
  it('shares a color across the days of a repeating event', () => {
    expect(eventKey({ id: 'A/1', ext: 'x@google.com/RID=77' })).toBe(eventKey({ id: 'B/2', ext: 'x@google.com' }))
    expect(eventKey({ id: 'A/1' })).toBe('event:A')
    expect(read({}).hue).toBe('Work')
    expect(read({}, { 'event:A': { color: '#112233', own: true } }).hue).toBe('event:A')
  })
  it('knows what comes next', () => {
    const e = [ev('10:00', '11:00'), ev('09:00', '09:30', { declined: true, busy: false }), ev('12:00', '13:00')], d = dayInfo('2026-12-28', [], e, s)
    expect([nextUp(d, 540)?.id, nextUp(d, 630)?.id, nextUp(d, 700)?.id, nextUp(d, 900)?.id]).toEqual(['10:00', '10:00', '12:00', undefined])
  })
})
describe('tasks for Claude', () => {
  const says = (next: string) => forClaude({ title: 'P - T', kind: 'open', status: 'Needs me', next })
  it('finds the ones that ask for it', () => expect(['Ask Claude to renew it.', 'Tell Claude to install it', 'Send the photo to Claude', 'Read what Claude wrote', 'Tell Claude yes or no to it', 'Decide, then have Claude do it'].map(says)).toEqual([true, true, true, false, false, false]))
})
