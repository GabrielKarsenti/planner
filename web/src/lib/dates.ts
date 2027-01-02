import { format, parseISO } from 'date-fns'

const two = (n: number) => String(n).padStart(2, '0')
// these four are called thousands of times for one redraw, so plain dates skip the library
export const iso = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
export const at = (day: string) => (/^\d{4}-\d\d-\d\d$/.test(day) ? new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8)) : parseISO(day))
export const plus = (day: string, n: number) => { const d = at(day); d.setDate(d.getDate() + n); return iso(d) }
const count = (day: string) => { const d = at(day); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5 } // not by the clock, since a day can be 23 or 25 hours long
export const gap = (from: string, to: string) => count(to) - count(from)
export const isDate = (day: string) => /^\d{4}-/.test(day)
export const mondayOf = (day: string) => plus(day, -((at(day).getDay() + 6) % 7))

/** "Today", "Tomorrow", "Wednesday" within a week, otherwise "Wed, Jan 6". */
export function dayLabel(day: string, today: string) {
  if (day === 'This week') return 'This week'
  if (!day) return 'No day'
  const n = gap(today, day)
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n === -1) return 'Yesterday'
  return format(at(day), n > 1 && n < 7 ? 'EEEE' : 'EEE, MMM d')
}
export function dueLabel(due: string, today: string) {
  const n = gap(today, due)
  return n < 0 ? `Was due ${format(at(due), 'MMM d')}` : `Due ${n < 2 ? dayLabel(due, today).toLowerCase() : dayLabel(due, today)}`
}
export const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3)
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export function clock(t: string | Date) {
  const m = typeof t === 'string' ? toMin(t) : t.getHours() * 60 + t.getMinutes()
  const h = Math.floor(m / 60) % 24
  return `${h % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`
}
/** “9 to 10 AM”, “11 AM to 1 PM”, and “11:30 PM to 1 AM” when it runs past midnight. Both are minutes of the day it starts on. */
export const range = (a: number, b: number) => `${clock(fromMin(a)).replace(Math.floor(a / 720) === Math.floor(b / 720) ? / [AP]M$/ : /$^/, '')} to ${clock(fromMin(b % 1440))}`
export function hourName(h: number) { return h === 12 ? 'Noon' : h === 0 || h === 24 ? 'Midnight' : `${h % 12} ${h < 12 ? 'AM' : 'PM'}` }
export function long(min: number) {
  const h = Math.floor(min / 60), m = Math.round(min % 60)
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`
}
export const roughly = (min: number) => (min < 60 ? long(Math.round(min / 5) * 5) : `${(Math.round(min / 30) / 2).toString().replace('.5', '½').replace(/^0½/, '½')} h`)

/** Reads a typed time: "6", "6:30", "6pm", "18:30", "noon". Without am or pm, 1 to 6 means the afternoon or evening. Null means it isn't a time. */
export function readTime(s: string): string | null {
  const t = s.trim().toLowerCase().replace(/\./g, '')
  if (!t) return ''
  if (t === 'noon') return '12:00'
  const m = /^(\d{1,2})(?::?([0-5]\d))?\s*(am?|pm?)?$/.exec(t)
  if (!m) return null
  let h = +m[1]
  if (h > 23 || (m[3] && (h < 1 || h > 12))) return null
  if (m[3]) h = (h % 12) + (m[3][0] === 'p' ? 12 : 0)
  else if (h >= 1 && h <= 6 && m[1].length === 1) h += 12
  return fromMin(h * 60 + +(m[2] ?? 0))
}
/** Lengths the way a planner shows them: 0:30, 1:15. */
export const hm = (min: number) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`
export const sundayOf = (d: string) => plus(d, -at(d).getDay())
/** The first day of the month `n` months after this one. */
export const monthAfter = (day: string, n: number) => { const d = at(day); return iso(new Date(d.getFullYear(), d.getMonth() + n, 1)) }
/** Whole weeks, Sunday to Saturday, that cover a month. */
export function monthDays(day: string) {
  const first = monthAfter(day, 0), start = sundayOf(first), weeks = Math.ceil(gap(start, monthAfter(day, 1)) / 7)
  return Array.from({ length: weeks * 7 }, (_, n) => plus(start, n))
}

/** 45m, 2h, 1h 20m. */
export const short = (m: number) => [m >= 60 && `${Math.floor(m / 60)}h`, (m % 60 || m < 1) && `${Math.round(m % 60)}m`].filter(Boolean).join(' ')
/** Reads a typed length: 45, 45m, 2h, 1.5 h, 1h 20, 1:20. A bare number is minutes, unless it has a decimal point. Null when it can't. */
export function readLength(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/about|~/g, '').trim(); let m
  if ((m = t.match(/^(\d+):(\d\d)$/))) return +m[1] * 60 + +m[2] || null
  if ((m = t.match(/^(\d+(?:\.\d+)?|\.\d+)\s*(?:h|hr|hrs|hour|hours)(?:\s*(\d+)\s*(?:m|min|mins|minutes)?)?$/))) return Math.round(+m[1] * 60 + +(m[2] ?? 0)) || null
  if ((m = t.match(/^(\d+)\s*(?:m|min|mins|minutes)?$/))) return +m[1] || null
  if ((m = t.match(/^(\d*\.\d+)$/))) return Math.round(+m[1] * 60) || null
  return null
}
/** Quick answers to "how long did it take?", around what was planned. */
export function nearby(plan: number): number[] {
  const neat = (m: number) => (m < 60 ? Math.max(5, Math.round(m / 5) * 5) : m < 240 ? Math.round(m / 15) * 15 : Math.round(m / 30) * 30)
  return [...new Set([plan * 0.5, plan, plan * 1.5, plan * 2].map(neat))]
}
