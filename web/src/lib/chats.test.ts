import { expect, test } from 'vitest'
import { ago, chatPlace, classOf, loose } from './chats'
import type { Chat, Item, State } from './types'

const chat = (o: Partial<Chat>): Chat => ({ id: 'local_1', title: 'x', tab: 'Swoop', link: 'claude://claude.ai/epitaxy/local_1', last: 0, asks: false, note: '', ...o })
const now = new Date(2026, 11, 28, 9, 0).getTime(), back = (min: number) => ago(now - min * 60000, now)
test('how long ago', () => { expect([back(0), back(5), back(180), back(600), back(60 * 24 * 4), back(60 * 24 * 21), back(60 * 24 * 90)]).toEqual(['Just now', '5 min ago', '3 h ago', 'Yesterday', '4 days ago', '3 weeks ago', '3 months ago']) })
test('a School chat finds its class', () => { expect(classOf({ title: 'Math120 exam prep' }, ['ENGR 110', 'MATH 120'])).toBe('MATH 120'); expect(classOf({ title: 'Research' }, ['ENGR 110'])).toBe('') })
test('a card from a chat lands in the same project', () => {
  const s = { tabs: [{ name: 'Swoop', group: 'software', area: 'Projects', project: 'Swoop' }], names: { courses: ['ENGR 110'], projects: [], students: [] } } as Pick<State, 'tabs' | 'names'>
  expect(chatPlace(chat({}), s)).toEqual({ area: 'Projects', project: 'Swoop' }); expect(chatPlace(chat({ tab: 'School', title: 'ENGR 110 lab' }), s)).toEqual({ area: 'Classes', project: 'ENGR 110' })
})
test('a chat with a card stays off the list until it is used again', () => {
  const day = (d: string) => new Date(`${d}T12:00:00`).getTime(), c = chat({ asks: false, last: day('2026-12-20') })
  const card = (status: string, done = '', saved = 0) => ({ chat: c.link, status, done, saved }) as Item
  expect(loose([c], [card('Needs me')])).toEqual([]); expect(loose([c], [])).toEqual([c])
  expect(loose([c], [card('Done', '2026-12-20')])).toEqual([]); expect(loose([c], [card('Done', '2026-12-07', day('2026-12-28'))])).toEqual([])
  expect(loose([c], [card('Done', '2026-12-07')])).toEqual([c]); expect(loose([c], [card('Done', '2026-12-07'), card('Later')])).toEqual([])
  const asking = { ...c, asks: true }; expect(loose([asking], [card('Done', '2026-12-20')])).toEqual([asking])
})
