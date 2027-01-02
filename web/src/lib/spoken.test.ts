import { expect, test } from 'vitest'
import { dayFrom, fromSpeech, known, type Said } from './spoken'
import type { Item, Names } from './types'

const today = '2026-12-29' // a Tuesday
const say = (s: Partial<Said>): Said => ({ said: '', title: 'x', place: 'Personal', day: '', time: '', part: 'any', minutes: 30, due: '', repeat: '', ...s })
const task = (title: string, more = {}) => ({ id: title, kind: 'plan', title, status: 'To do', area: 'Personal', project: '', day: '', time: '', minutes: 30, due: '', repeat: '', next: '', ...more }) as unknown as Item
const names: Names = { courses: ['ME 210'], projects: ['Weather Station'], students: [], lifestyle: ['Gym'] }
const quiet = () => ({ blocks: [], open: 600 })
const run = (plans: Said[], changed = 'none', items: Item[] = [], info: Parameters<typeof fromSpeech>[7] = quiet) => fromSpeech(plans, changed, items, names, today, 9 * 60, { dayStart: 8, dayEnd: 23 }, info, [...new Set(plans.map(p => p.said))].join('. '))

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
  // the project's name alone isn't the task, and another number is another problem set
  const more = [task('Reinstall Weather Station on the iPhone', { area: 'Projects', project: 'Weather Station' }), task('Problem set 3', { area: 'Classes', project: 'ME 210' }), task('Gym - Lower', { area: 'Lifestyle', project: 'Gym' }), task('Gym - Upper', { area: 'Lifestyle', project: 'Gym' })]
  const match = (said: string, title: string) => known(say({ said, title }), more)?.title
  expect(match('next week I want to start on the Weather Station report', 'Start Weather Station report')).toBeUndefined()
  expect(match('do problem set 4 for ME 210', 'Do problem set 4')).toBeUndefined()
  expect(match('finish ME 210 problem set 3', 'Finish problem set 3')).toBe('Problem set 3')
  expect(match('move Gym Lower to tomorrow at 9', 'Move Gym Lower')).toBe('Gym - Lower')
  expect(match('go to the gym', 'Go to the gym')).toBeUndefined()
  expect(match('reinstall Weather Station on my iPhone', 'Reinstall Weather Station on iPhone')).toBe('Reinstall Weather Station on the iPhone')
})
test('an hour counts only if he said it, also in a correction', () => {
  const [gym, app] = run([say({ said: 'go to the gym tomorrow at 5', title: 'Go to the gym', day: 'tomorrow', time: '18:00', minutes: 60 }), say({ said: 'on Thursday morning work on the app', day: 'Thursday', time: '09:15', part: 'morning' })], 'gym is at 6, not 5')
  expect([gym.day, gym.time, gym.area, gym.project]).toEqual(['2026-12-30', '18:00', 'Lifestyle', 'Gym'])
  expect([app.day, app.time]).toEqual(['2026-12-31', '08:00'])
})
test('free times go around the calendar and each other', () => {
  const info = () => ({ blocks: [{ from: 600, to: 660, kind: 'event', ev: { busy: true } }] as never, open: 500 })
  const rows = run([say({ said: 'x tomorrow', day: 'tomorrow', minutes: 60 }), say({ said: 'y tomorrow', title: 'y', day: 'tomorrow', minutes: 60 })], 'none', [], info)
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
test('a task you already have can be made a new one on the check page', () => {
  const have = [task('Finish my resume', { day: '2026-12-31', time: '15:00', minutes: 45, due: '2027-01-08' })]
  const [r] = run([say({ said: 'finish my resume tomorrow at 4', title: 'Finish resume', day: 'tomorrow', time: '16:00', minutes: 90 })], 'none', have)
  expect([r.item?.title, r.day, r.time, r.minutes, r.due, r.fresh?.title]).toEqual(['Finish my resume', '2026-12-30', '16:00', 45, '2027-01-08', 'Finish resume'])
})
test('each plan keeps its own part of a sentence the model copied whole', () => {
  const cut = (said: string, ...plans: [string, Partial<Said>?][]) => run(plans.map(([title, more]) => say({ said, title, ...more })), 'none').map(r => `${r.title} ${r.day.slice(5)} ${r.time} ${r.due.slice(5)}`.trim())
  expect(cut('Tomorrow I want to sleep in and then go to the gym at 11', ['Sleep in', { day: 'Sunday', time: '00:00' }], ['Go to the gym', { day: 'Sunday', time: '11:00' }])).toEqual(['Sleep in 12-30 10:00', 'Go to the gym 12-30 11:00'])
  expect(cut('Thursday I need to do laundry, clean my room, and finish the reading for ME 210, which is due Friday at 9 a.m.', ['Do laundry', { day: 'Thursday' }], ['Clean my room', { day: 'Thursday' }], ['Finish reading for ME 210', { day: 'Thursday', due: 'Friday' }]))
    .toEqual(['Do laundry 12-31 10:00', 'Clean my room 12-31 10:30', 'Finish reading for ME 210 12-31 11:00 01-01'])
  expect(cut('Buy groceries, vacuum my room and email the landlord tomorrow', ['Buy groceries', { day: 'tomorrow' }], ['Vacuum room', { day: 'tomorrow' }], ['Email landlord', { day: 'tomorrow' }])).toEqual(['Buy groceries 12-30 10:00', 'Vacuum room 12-30 10:30', 'Email landlord 12-30 11:00'])
  expect(cut('Tomorrow I have tutoring at 4, then gym at 6, and Thursday, I do laundry', ['Tutoring', { day: 'tomorrow' }], ['Gym', { day: 'tomorrow' }], ['Do laundry', { day: 'Thursday' }])).toEqual(['Tutoring 12-30 16:00', 'Gym 12-30 18:00', 'Do laundry 12-31 10:00'])
  expect(cut("I'll finish the slides tonight and send them to my professor tomorrow morning", ['Finish slides', { day: 'today', part: 'evening' }])).toEqual(['Finish slides 12-29 17:00'])
  expect(cut("Wednesday after class, like at four, I'm going to the gym", ['Go to the gym', { day: 'Wednesday' }])).toEqual(['Go to the gym 12-30 16:00'])
})
test('a day, hour, part of the day or repeat the model made up is left out', () => {
  const one = (said: string, more: Partial<Said>) => { const [r] = run([say({ said, title: 'x', ...more })], 'none'); return [r.day, r.time, r.repeat, r.picked] }
  expect(one('take my vitamins every day at 9:30 a.m.', { day: 'Monday', time: '09:30', repeat: 'Daily' })).toEqual([today, '09:30', 'Daily', false])
  expect(one('read for twenty minutes', { time: '20:00' })).toEqual([expect.any(String), '10:00', '', true])
  expect(one('every weeknight I want to study for an hour', { day: 'Monday', repeat: 'Every 3 days' }).slice(1, 3)).toEqual(['17:00', 'Weekdays'])
  expect(one('call the bank', { repeat: 'Weekly' })[2]).toBe('')
  expect(one('finish the report by 6 p.m. tomorrow', { part: 'evening', due: 'tomorrow' }).slice(0, 2)).toEqual([expect.any(String), '10:00'])
  expect(one("I'm not going to the gym tomorrow, but I need to buy a new water bottle", { title: 'Buy water bottle' })[3]).toBe(true)
  expect(one('after lunch tomorrow I want to call the bank', { day: 'tomorrow', part: 'afternoon' }).slice(0, 2)).toEqual(['2026-12-30', '13:00'])
  expect(one("after my 2 o'clock class tomorrow I want to go to office hours", { day: 'tomorrow', time: '14:00' }).slice(0, 2)).toEqual(['2026-12-30', '15:00'])
})
test('a deadline he corrects stays a deadline, and nothing is planned after one', () => {
  const [lab] = run([say({ said: 'The lab report is due Wednesday, no wait, Thursday', title: 'Submit lab report', day: 'Thursday', due: 'Thursday' })], 'Thursday')
  expect([lab.due, lab.picked, lab.day < lab.due]).toEqual(['2026-12-31', true, true])
  const [card] = run([say({ said: 'I need to pay my credit card before the 5th', title: 'Pay credit card', day: 'Friday', due: 'Friday' })])
  expect([card.due, card.picked, card.day <= card.due]).toEqual(['2027-01-04', true, true])
})
test('a day he takes back is left out, and the others stay', () => {
  const days = (text: string, more: Partial<Said> = {}) => fromSpeech([say({ said: text, title: 'Gym', ...more })], 'none', [], names, today, 600, { dayStart: 8, dayEnd: 23 }, () => ({ blocks: [], open: 600 }), text).map(r => r.day)
  expect(days('Gym on Wednesday and Thursday. Actually skip Thursday.', { day: 'Wednesday' })).toEqual(['2026-12-30'])
  expect(days('Gym on Wednesday and Thursday, no wait, not Wednesday', { day: 'Thursday' })).toEqual(['2026-12-31'])
  expect(days('I want to skip Thursday and go to the gym on Wednesday', { day: 'Wednesday' })).toContain('2026-12-30')
  expect(days('Gym on Wednesday and Thursday', { day: 'Wednesday' })).toEqual(['2026-12-30', '2026-12-31'])
})
