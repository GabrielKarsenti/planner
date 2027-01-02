import { expect, test } from 'vitest'
import { resolve } from './parse'
import type { Names } from './types'

// Plans typed the way he writes them, on a Friday at 2 PM unless another moment is given: day, time, minutes, deadline.
const names = { courses: ['COMPSCI 110', 'ENGR 130', 'MATH 120'], projects: ['Swoop', 'Planner', 'Weather Station', 'Wattwind'], lifestyle: ['Gym'], students: ['Noah', 'Maya'], past: [] } as unknown as Names
const FRI = '2027-01-01T14:00'
const T: [string, string, string][] = [
    // two days are two tasks
  ['Tuesday and Thursday at 3 call the lab', FRI, '2027-01-05 15:00 - - | 2027-01-07 15:00 - -'], ['homework due Monday and Wednesday', FRI, '- - - 2027-01-04 | - - - 2027-01-06'], ['every Tuesday and Thursday gym at 6', FRI, '2027-01-05 18:00 - - | 2027-01-07 18:00 - -'],
  ['call mom Mon, Wed, and Fri at 8pm', FRI, '2027-01-04 20:00 - - | 2027-01-06 20:00 - - | 2027-01-01 20:00 - -'],
  // the evening, unless it's a morning thing
  ['dinner at 7', FRI, '2027-01-01 19:00 - -'], ['party tonight at 9', FRI, '2027-01-01 21:00 - -'], ['breakfast at 6', FRI, '2027-01-02 06:00 - -'], ['movie Saturday at 8', FRI, '2027-01-02 20:00 - -'], ['lunch with Sam at 1', FRI, '2027-01-02 13:00 - -'], ['class at 8', FRI, '2027-01-02 08:00 - -'],
  // "Sunday at midnight" is Sunday night, and 12 AM is the night before
  ['lab report due Jan 8 at midnight', FRI, '- - - 2027-01-08'], ['project due Sunday at midnight', FRI, '- - - 2027-01-03'], ['project due by midnight on Sunday', FRI, '- - - 2027-01-03'], ['project due Sunday 12am', FRI, '- - - 2027-01-02'], ['quiz due tomorrow by midnight', FRI, '- - - 2027-01-02'],
  ['finish essay Saturday by 5pm', FRI, '2027-01-02 - - 2027-01-02'], ['finish essay Saturday by midnight', FRI, '2027-01-02 - - 2027-01-02'],
  // a repeat starts on a day it happens, still ahead
  ['stretch every weekday at 8am', FRI, '2027-01-04 08:00 - -'], ['seminar every Friday at 10am', FRI, '2027-01-08 10:00 - -'], ['seminar every Friday at 4pm', FRI, '2027-01-01 16:00 - -'], ['vitamins every day at 8am', FRI, '2027-01-02 08:00 - -'], ['vitamins every day at 9pm', FRI, '2027-01-01 21:00 - -'],
  ['call mom tomorrow at 5', FRI, '2027-01-02 17:00 - -'], ['gym at 6', FRI, '2027-01-01 18:00 - -'], ['gym at 9', FRI, '2027-01-02 09:00 - -'],
  ['finish the essay by Monday', FRI, '- - - 2027-01-04'], ['essay due Jan 5 at 11:59pm', FRI, '- - - 2027-01-05'], ['read chapter 3 for 45 minutes on sunday', FRI, '2027-01-03 - 45 -'],
  ['meet Sam from 11pm to 1am', FRI, '2027-01-01 23:00 120 -'], ['movie at 11:30 pm for 2 hours', FRI, '2027-01-01 23:30 120 -'], ['call at midnight', FRI, '2027-01-02 00:00 - -'], ['lunch at noon tomorrow', FRI, '2027-01-02 12:00 - -'],
  ['pay rent on the 31st', FRI, '2027-01-31 - - -'], ['pay rent every month on the 31st', FRI, '2027-01-31 - - -'], ['dentist Feb 29', '2027-02-01T09:00', '- - - -'], ['dentist on 3/14 at 2:30am', '2027-03-10T09:00', '2027-03-14 02:30 - -'],
  ['study from 1am to 3am on March 14', '2027-03-10T09:00', '2027-03-14 01:00 120 -'], ['study from 12am to 3am on November 7', '2027-11-01T09:00', '2027-11-07 00:00 180 -'],
  ['laundry tonight', FRI, '2027-01-01 - - -'], ['email prof this week', FRI, 'This week - - -'], ['plan trip next week', FRI, '2027-01-04 - - -'], ['dinner with Maya next Friday at 7', FRI, '2027-01-08 19:00 - -'],
  ['buy milk', FRI, '- - - -'], ['homework before Tuesday', FRI, '- - - 2027-01-04'], ['homework due tomorrow', FRI, '- - - 2027-01-02'], ['homework due today', FRI, '- - - 2027-01-01'], ['finish lab by end of the week', FRI, '- - - 2027-01-03'],
  ['work on Swoop for 1.5 hours tomorrow', FRI, '2027-01-02 - 90 -'], ['work on Swoop for an hour and a half', FRI, '- - 90 -'], ['30 min run at 7am', FRI, '2027-01-02 07:00 30 -'], ['run in 2 hours', FRI, '2027-01-01 16:00 - -'],
  ['tutor Noah Saturday 3-4pm', FRI, '2027-01-02 15:00 60 -'], ['tutor Noah Saturday 3-4:30', FRI, '2027-01-02 15:00 90 -'], ['tutor Noah every Saturday at 3', FRI, '2027-01-02 15:00 - -'], ['clean room Sat and Sun', FRI, '2027-01-02 - - - | 2027-01-03 - - -'],
  ['meeting 10:30-11:15', FRI, '2027-01-02 10:30 45 -'], ['dec 31 party 9pm', FRI, '2027-12-31 21:00 - -'], ['call bank 1/2', FRI, '2027-01-02 - - -'], ['take out trash every weekday at 8pm', FRI, '2027-01-01 20:00 - -'],
  ['Submit form by 5pm today', FRI, '- - - 2027-01-01'], ['submit form by 5pm', FRI, '- - - 2027-01-01'], ['submit form by midnight', FRI, '- - - 2027-01-01'], ['submit form by midnight tonight', FRI, '- - - 2027-01-01'], ['submit form by noon tomorrow', FRI, '- - - 2027-01-02'],
  ['project demo Jan 15 due Jan 14', FRI, '2027-01-15 - - 2027-01-14'], ['write up 2027-02-03', FRI, '2027-02-03 - - -'], ['gym now', FRI, '- - - -'], ['walk at 3:00', FRI, '2027-01-01 15:00 - -'], ['walk at 1', FRI, '2027-01-02 13:00 - -'],
  ['Read 20 pages of Sapiens', FRI, '- - - -'], ['Problem 5 and 6 of problem set 2', FRI, '- - - -'], ['Fix issue 42 in Planner at 4', FRI, '2027-01-01 16:00 - -'], ['Buy 3 apples', FRI, '- - - -'], ['Call 911 museum about tickets', FRI, '- - - -'],
]
test.each(T)('%s (%s)', (words, now, want) => {
  expect(resolve(words, new Date(now), names).map(x => [x.day || '-', x.time || '-', x.minutes ?? '-', x.due || '-'].join(' ')).join(' | ')).toBe(want)
})
test('the words that say when are left out of the name, and nothing else is', () => {
  const name = (w: string) => resolve(w, new Date(FRI), names).map(x => x.title)
  expect(name('clean room Sat and Sun')).toEqual(['Clean room', 'Clean room'])
  expect(name('buy sun screen and hats')).toEqual(['Buy sun screen and hats'])
  expect(name('Submit form by midnight')).toEqual(['Submit form'])
  expect(name('Fix issue 42 in Planner at 4')).toEqual(['Fix issue 42 in Planner'])
  expect(resolve('submit form by midnight', new Date(FRI), names)[0].notes).toBe('Due at midnight')
})
test('sizes and shares are not dates, and short dates still are', () => {
  const one = (w: string) => { const x = resolve(w, new Date(FRI), names); return `${x.map(d => d.title).join(' + ')}|${x[0].day}|${x[0].due}` }
  for (const w of ['Order 3/8 bolts', 'Order 1/4-20 screws', 'Drill the 5/16" hole', 'Cut the 1/2 inch plywood', 'Buy 8-32 x 3/8 bolts', 'Use 1 1/2 inch pipe', 'Add 3/4 cup of flour', 'Finish 2/3 of the report', 'Get a 1/8 in. bit']) expect(one(w)).toBe(`${w}||`)
  expect(one('essay due 3/8')).toBe('Essay||2027-03-08')
  expect(one('dentist 1/8 at 3')).toBe('Dentist|2027-01-08|')
  expect(one('call Mom on 1/4')).toBe('Call Mom|2027-01-04|')
  expect(one('order 3/8 bolts by 1/16')).toBe('Order 3/8 bolts||2027-01-16')
})
test('hours, lengths and days written out in words', () => {
  const one = (w: string, now = FRI) => resolve(w, new Date(now), names).map(x => `${x.title} | ${[x.day, x.time, x.minutes, x.due && `due ${x.due}`, x.repeat, x.notes].filter(Boolean).join(' ')}`.trim()).join(' + ')
  const all: [string, string][] = [
    ['call mom at half past six', 'Call mom | 2027-01-01 18:30'],
    ['gym at quarter to seven tomorrow', 'Gym | 2027-01-02 18:45'],
    ['dentist January twentieth at two', 'Dentist | 2027-01-20 14:00'],
    ['study for two hours on Sunday', 'Study | 2027-01-03 120'],
    ['run for forty five minutes tomorrow at seven in the morning', 'Run | 2027-01-02 07:00 45'],
    ['a week from Monday physical', 'Physical | 2027-01-11'],
    ['in three days return library books', 'Return library books | 2027-01-04'],
    ['in two weeks renew passport', 'Renew passport | 2027-01-15'],
    ['the day after tomorrow run', 'Run | 2027-01-03'],
    ['pay rent first of every month', 'Pay rent | 2027-01-01 Monthly'],
    ['pay rent before the 10th', 'Pay rent | due 2027-01-09'],
    // numbers that count things stay in the name
    ['two weeks of notes to review', 'Two weeks of notes to review |'],
    ['apply to three internships', 'Apply to three internships |'],
  ]
  for (const [words, want] of all) expect(one(words)).toBe(want)
})
test('before and after something, and parts of the day', () => {
  const one = (w: string) => resolve(w, new Date(FRI), names).map(x => `${x.title} | ${[x.day, x.time, x.minutes, x.due && `due ${x.due}`, x.repeat, x.notes].filter(Boolean).join(' ')}`.trim()).join(' + ')
  const all: [string, string][] = [
    ['before my 10 a.m. meeting tomorrow print the handouts', 'Print the handouts | due 2027-01-02 Due at 10 AM'],
    ['print handouts before my 10 a.m. meeting tomorrow', 'Print handouts before my meeting | due 2027-01-02 Due at 10 AM'],
    ["after my 2 o'clock class on Monday go to office hours", 'Go to office hours | 2027-01-04 After 2 PM'],
    ['call the bank after lunch tomorrow', 'Call the bank | 2027-01-02 After lunch'],
    ['report by six tomorrow', 'Report | due 2027-01-02 Due at 6 PM'],
    ['the essay is due Sunday at 11:59', 'The essay | due 2027-01-03 Due at 11:59 PM'],
    ['study for the quiz on Monday', 'Study for the quiz | due 2027-01-04'],
    ['every weeknight study for an hour', 'Study | 2027-01-01 60 Weekdays In the evening'],
    ['weeknights at 8 practice Spanish', 'Practice Spanish | 2027-01-01 20:00 Weekdays In the evening'],
    ['every weekday morning run 20 minutes', 'Run | 2027-01-01 20 Weekdays In the morning'],
    ['clean my room in the evening', 'Clean my room | 2027-01-01 In the evening'],
  ]
  for (const [words, want] of all) expect(one(words)).toBe(want)
})
test('a day named with "until" is the next one, never the one that is over', () => {
  const one = (w: string, now = FRI) => { const [x] = resolve(w, new Date(now), names); return [x.day, x.time, x.minutes].filter(Boolean).join(' ') }
  expect(one('party Saturday until 5')).toBe('2027-01-02')
  expect(one('party Saturday 8pm until midnight')).toBe('2027-01-02 20:00 240')
  expect(one('stay at the lab Tuesday until 9:30pm')).toBe('2027-01-05')
  for (const d of ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) for (const end of ['until 5', 'until midnight', 'until 9:30pm', 'from 2 until 4', 'to 6pm'])
    for (let n = 1; n < 8; n++) { const now = `2027-01-0${n}T14:00`, day = resolve(`work ${d} ${end}`, new Date(now), names)[0].day; expect([`work ${d} ${end}`, now, day >= now.slice(0, 10)]).toEqual([`work ${d} ${end}`, now, true]) }
})
