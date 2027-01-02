import { at, gap, iso, isDate, plus } from './dates'
import type { Item } from './types'

/** Which day of the month a monthly plan is for. One for the 31st is on the 28th in February, and back on the 31st in March. */
const monthday = (i: Pick<Item, 'day' | 'monthDay'>) => i.monthDay || at(i.day).getDate()
const lastOf = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()

/** The next day of a repeating plan, worked out the same way server.py does it. */
export function step(d: string, repeat: Item['repeat'], on: number): string {
  if (repeat === 'Daily') return plus(d, 1)
  if (repeat === 'Every 3 days') return plus(d, 3)
  if (repeat === 'Weekly') return plus(d, 7)
  if (repeat === 'Weekdays') { do d = plus(d, 1); while ([0, 6].includes(at(d).getDay())); return d }
  const first = new Date(at(d).getFullYear(), at(d).getMonth() + 1, 1)
  return iso(new Date(first.getFullYear(), first.getMonth(), Math.min(on, lastOf(first))))
}

/** The next day after he finished it, also the way server.py does it. Until 4 in the morning that counts for the evening before, so a late night doesn't skip a day. */
export function following(i: Pick<Item, 'day' | 'repeat' | 'monthDay'>, done: string, ended: string, today: string): string {
  const start = isDate(i.day) ? i.day : today, on = monthday({ ...i, day: start }), end = ended && ended < '04:00' ? plus(done, -1) : done
  let next = step(start, i.repeat, on)
  while (next <= end || next < today) next = step(next, i.repeat, on)
  return next
}

/** Does a repeating plan come round again on this day? Its own day doesn't count. */
export function comesRound(i: Pick<Item, 'day' | 'repeat' | 'monthDay'>, day: string) {
  if (!i.repeat || !isDate(i.day) || day <= i.day) return false
  const d = at(day), week = d.getDay()
  if (i.repeat === 'Monthly') return d.getDate() === Math.min(monthday(i), lastOf(d))
  if (i.repeat === 'Weekdays') return week > 0 && week < 6
  return i.repeat === 'Daily' || gap(i.day, day) % (i.repeat === 'Weekly' ? 7 : 3) === 0
}
