import { expect, test } from 'vitest'
import { dayFrom, fromSpeech, known, type Said } from './spoken'
import type { Item, Names } from './types'

const today = '2026-12-29' // a Tuesday
const say = (s: Partial<Said>): Said => ({ said: '', title: 'x', place: 'Personal', day: '', time: '', part: 'any', minutes: 30, due: '', repeat: '', ...s })
const task = (title: string, more = {}) => ({ id: title, kind: 'plan', title, status: 'To do', area: 'Personal', project: '', day: '', time: '', minutes: 30, due: '', repeat: '', next: '', ...more }) as unknown as Item
const names: Names = { courses: ['ME 210'], projects: ['Weather Station'], students: [], lifestyle: ['Gym'] }
const quiet = () => ({ blocks: [], open: 600 })
const run = (plans: Said[], changed = 'none', items: Item[] = [], info: Parameters<typeof fromSpeech>[7] = quiet) => fromSpeech(plans, changed, items, names, today, 9 * 60, { dayStart: 8, dayEnd: 23 }, info)

test('days are worked out from the words', () => {
  expect(['today', 'tomorrow', 'Thursday', 'Sunday', 'next Monday', 'next Tuesday', 'January 5', 'this week', ''].map(w => dayFrom(w, '', today)))
    .toEqual([today, '2026-12-30', '2026-12-31', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-05', 'This week', ''])
  expect(dayFrom('Tuesday', 'due next Tuesday', today)).toBe('2027-01-05')
  expect(dayFrom('Tuesday', 'print it today', today)).toBe(today)
})
test('a task he has is only used when it is the same work', () => {
  const have = [task('Finish my resume'), task('Reply to Dr. Patel about the lab spot')]
  expect(known(say({ said: 'work on the planner app for 2 hours', title: 'Work on the planner app' }), have)).toBeUndefined()
  expect(known(say({ said: 'email Dr. Patel back about the lab', title: 'Email Dr. Patel about the lab' }), have)?.title).toMatch(/Patel/)
  expect(known(say({ said: 'finish my resume by Friday', title: 'Finish resume' }), have)?.title).toBe('Finish my resume')
})
test('an hour counts only if he said it, also in a correction', () => {
  const [gym, app] = run([say({ said: 'go to the gym tomorrow at 5', title: 'Go to the gym', day: 'tomorrow', time: '18:00', minutes: 60 }), say({ said: 'on Thursday morning work on the app', day: 'Thursday', time: '09:15', part: 'morning' })], 'gym is at 6, not 5')
  expect([gym.day, gym.time, gym.area, gym.project]).toEqual(['2026-12-30', '18:00', 'Lifestyle', 'Gym'])
  expect([app.day, app.time]).toEqual(['2026-12-31', '08:00'])
})
test('free times go around the calendar and each other', () => {
  const info = () => ({ blocks: [{ from: 600, to: 660, kind: 'event', ev: { busy: true } }] as never, open: 500 })
  const rows = run([say({ day: 'tomorrow', minutes: 60 }), say({ title: 'y', day: 'tomorrow', minutes: 60 })], 'none', [], info)
  expect(rows.map(r => r.time)).toEqual(['11:00', '12:00'])
})
test('a deadline without a day finds a day before it', () => {
  const [r] = run([say({ said: 'ME 210 problem set due Friday', due: 'Friday' })])
  expect([r.area, r.project, r.due, r.day <= r.due, r.picked]).toEqual(['Classes', 'ME 210', '2027-01-01', true, true])
})
test('a correction does not add the plan twice', () => {
  const gym = say({ said: 'gym tomorrow at 5', title: 'Go to the gym', day: 'tomorrow', time: '17:00' })
  const rows = run([gym, { ...gym, said: 'make the gym at 6 instead', day: '', time: '18:00' }], 'gym is at 6, not 5')
  expect(rows.map(r => [r.day, r.time])).toEqual([['2026-12-30', '18:00']])
  expect(run([gym, { ...gym, day: 'Friday' }]).length).toBe(2)
})
