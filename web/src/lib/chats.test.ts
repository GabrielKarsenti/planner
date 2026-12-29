import { expect, test } from 'vitest'
import { ago } from './chats'
import { shortName, under } from './types'
const now = new Date(2026, 11, 28, 9, 0).getTime(), back = (min: number) => ago(now - min * 60000, now)
test('how long ago', () => { expect([back(0), back(5), back(180), back(600), back(60 * 24 * 4), back(60 * 24 * 21), back(60 * 24 * 90)]).toEqual(['Just now', '5 min ago', '3 h ago', 'Yesterday', '4 days ago', '3 weeks ago', '3 months ago']) })
test('an open note goes by what there is to do', () => {
  const i = { kind: 'open', title: 'Swoop - New design', next: 'Open Swoop and look at it.', status: 'Needs me' }
  expect([shortName(i), under(i)]).toEqual(['Open Swoop and look at it', 'New design']); expect([shortName({ ...i, status: 'Done' }), under({ ...i, status: 'Done' })]).toEqual(['New design', ''])
  expect([shortName({ ...i, next: '' }), under({ ...i, kind: 'plan' })]).toEqual(['New design', i.next])
})
