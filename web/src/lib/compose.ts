import { isDate } from './dates'
import type { Area, Draft, Item, Repeat } from './types'

/** A plan being checked. `item` is set when it's a task you already had, and `fresh` is what you said, in case it's a new task after all. */
export type Row = Draft & { item?: Item; fresh?: { title: string; area: Area; project: string; repeat: Repeat; notes: string } }
/** What was picked by hand. A place is written "Area|Project". */
export interface Pick { place?: string; day: string; time: string; minutes: number | null; due: string }
export const NOTHING: Pick = { day: '', time: '', minutes: null, due: '' }

export const placeOf = (r: { area: Area; project: string }) => `${r.area}|${r.project}`
export const inPlace = (v: string) => { const n = v.indexOf('|'); return { area: v.slice(0, n) as Area, project: v.slice(n + 1) } }
export const fromItem = (i: Item): Row => ({ item: i, title: i.title, area: i.area, project: i.project, day: i.day, time: i.time, minutes: i.minutes, due: i.due, repeat: i.repeat, notes: '', picked: false })

const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3)
const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** Gives tasks one start time, each beginning when the one before it on that day ends. Nothing runs into the next day. */
function inTurn(rows: Row[], time: string, which: (r: Row) => boolean): Row[] {
  const next = new Map<string, number>()
  return rows.map(r => {
    if (!which(r)) return r
    const at = next.get(r.day) ?? mins(time)
    if (at >= 1440) return { ...r, time: '' }
    next.set(r.day, at + (r.minutes ?? 30))
    return { ...r, time: text(at) }
  })
}

/** Uses what was picked before sorting. A day, time or deadline in the words wins, and a picked place always does. */
export function fill(rows: Row[], pick: Pick, today: string, open: (due: string, minutes: number) => string): Row[] {
  const day = pick.day || (pick.time ? today : '')
  const placed = rows.map(r => {
    const x = { ...r, ...(pick.place && !r.item && inPlace(pick.place)), due: r.due || pick.due, minutes: r.item && pick.minutes ? pick.minutes : r.minutes }
    if (day && (r.item || !x.day)) return { ...x, day, time: isDate(day) && !r.item ? x.time : '' }
    if (r.item ? !isDate(x.day) || x.day < today : x.due && !x.day) return { ...x, day: open(x.due, x.minutes ?? 30), time: '', picked: true }
    return x
  })
  return pick.time ? inTurn(placed, pick.time, r => !r.time && r.day === day && isDate(day)) : placed
}

/** Changes the rows picked while checking. Here what's picked always wins. */
export function change(rows: Row[], on: (n: number) => boolean, c: Partial<Pick>, today: string): Row[] {
  const hit = new Set<Row>(), out = rows.map((r, n) => {
    if (!on(n)) return r
    const x: Row = { ...r, ...(c.place && !r.item && inPlace(c.place)), ...(c.minutes !== undefined && { minutes: c.minutes }), ...(c.due !== undefined && { due: c.due }), ...(c.day !== undefined && { day: c.day, picked: false, ...(!isDate(c.day) && { time: '' }) }) }
    if (c.time !== undefined) { x.time = c.time; if (c.time && !isDate(x.day)) x.day = today }
    hit.add(x); return x
  })
  return c.time ? inTurn(out, c.time, r => hit.has(r)) : out
}

/** What saving a task you already had would change. Null when that's nothing. */
export function edits(r: Row): Record<string, unknown> | null {
  const c = Object.fromEntries((['day', 'time', 'minutes', 'due'] as const).filter(k => r[k] !== r.item![k]).map(k => [k, r[k]]))
  return Object.keys(c).length ? c : null
}
