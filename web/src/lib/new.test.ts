import { expect, test } from 'vitest'
import { comesRound } from './repeat'
import { land, resolve } from './parse'
const names = { courses: ['ENGR 130L'], projects: ['Swoop', 'Hunch'], students: ['Riley'], past: [], lifestyle: ['Gym'] }
const ref = new Date('2026-12-28T10:00'), one = (w: string, to?: any) => land(resolve(w, ref, names)[0], w, names, to)
const swoop = { area: 'Projects', project: 'Swoop' }
test('upper, lower, rest comes round every third day', () => {
  const p = { day: '2026-12-29', repeat: 'Every 3 days' as const }
  expect(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-04'].map(d => comesRound(p, d))).toEqual([false, false, false, false, true, true])
  expect(comesRound({ day: '2026-12-31', repeat: 'Monthly' }, '2027-02-28')).toBe(true)
  expect(comesRound({ day: '2027-01-01', repeat: 'Weekdays' }, '2027-01-02')).toBe(false)
})
test('every 3 days is understood', () => {
  const d = one('gym upper every 3 days starting tomorrow')
  expect([d.repeat, d.day, d.area, d.project]).toEqual(['Every 3 days', '2026-12-29', 'Lifestyle', 'Gym'])
})
test('plans land on the open tab unless the words name another place', () => {
  expect(one('fix the login bug tomorrow', swoop)).toMatchObject({ area: 'Projects', project: 'Swoop' })
  expect(one('call the store tomorrow', swoop)).toMatchObject({ project: 'Swoop' })
  expect(one('Hunch demo friday', swoop)).toMatchObject({ project: 'Hunch' })
  expect(one('ENGR 130L lab report friday', swoop)).toMatchObject({ area: 'Classes', project: 'ENGR 130L' })
  expect(one('tutor Riley at 5pm', swoop)).toMatchObject({ area: 'Tutoring', project: '' })
  expect(one('call the store tomorrow')).toMatchObject({ area: 'Personal', project: '' })
})
