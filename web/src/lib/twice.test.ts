import { expect, test } from 'vitest'
import { stray } from './twice'

const at = (what: string, ms: number, x = 100) => ({ what, x, y: 50, at: ms })
test('the second half of a double-click counts only on the same thing', () => {
  expect(stray(null, at('save', 0), false)).toBe(false)
  expect(stray(at('save', 0), at('the button behind it', 120), false)).toBe(true)
  expect(stray(at('next week', 0), at('next week', 120), false)).toBe(false) // stepping quickly
  expect(stray(at('check', 0), at('check', 120), true)).toBe(true) // or it would put the task back
  expect(stray(at('check', 0), at('check', 900), true)).toBe(false) // he changed his mind
  expect(stray(at('check', 0), at('another check', 150, 260), true)).toBe(false) // two different tasks, quickly
})
