import { at, dayLabel, gap, isDate, iso, plus, toMin } from './dates'
import type { Area, Ev, Item, Names, Settings, State } from './types'

const NOT_MINE = /avail\w*b\w*ty|avalab|holiday|birthday|motorsport/i
/** Until you choose otherwise: holidays, birthdays and other people's availability don't make a day busy. */
export function calendarChoice(c: { id: string; title: string; extra: boolean }, s: Settings) {
  return s.calendars[c.id] ?? { show: !/avail\w*b\w*ty/i.test(c.title), busy: !c.extra && !NOT_MINE.test(c.title) }
}

export function eventArea(title: string, calendar: string, n: Names): Area {
  const t = `${title} ${calendar}`
  if (/tutor/i.test(t) || n.students.some(s => title.startsWith(s))) return 'Tutoring'
  if (n.courses.some(c => t.toUpperCase().includes(c)) || /\b(lecture|midterm|final exam|office hours|recitation|problem set)\b/i.test(t)) return 'Classes'
  if (/\b(interview|recruiter|career fair|internship)\b/i.test(t)) return 'Internships'
  return 'Personal'
}

export function readEvents(s: State): Ev[] {
  const cals = new Map(s.calendar.calendars.map(c => [c.id, { ...c, ...calendarChoice(c, s.settings) }]))
  return s.calendar.events.flatMap(e => {
    const c = cals.get(e.calendar)
    if (!c?.show || e.declined) return []
    return [{ id: e.id, title: e.title, start: new Date(e.start), end: new Date(e.end), allDay: e.allDay, busy: c.busy && !e.free && !e.allDay, area: eventArea(e.title, c.title, s.names), place: e.place, calendar: c.title }]
  })
}

export const lengthOf = (i: { minutes: number | null }) => i.minutes ?? 30
export interface Span { from: number; to: number }
export interface Block extends Span { id: string; title: string; kind: 'event' | 'plan'; area: Area; lane: number; lanes: number; item?: Item; ev?: Ev }
export interface DayInfo { day: string; items: Item[]; allDay: Ev[]; blocks: Block[]; spans: Span[]; open: number; used: number; total: number; over: number; share: number; meets: number }

function join(spans: Span[]) {
  const out: Span[] = []
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1)
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to)
    else out.push({ ...s })
  }
  return out
}
function lanes(blocks: Block[]) {
  blocks.sort((a, b) => a.from - b.from || b.to - a.to)
  let group: Block[] = [], end = -1
  const close = () => { const n = Math.max(0, ...group.map(b => b.lane + 1)); group.forEach(b => (b.lanes = n)); group = [] }
  for (const b of blocks) {
    if (b.from >= end) close()
    const taken = new Set(group.filter(g => g.to > b.from).map(g => g.lane))
    b.lane = 0
    while (taken.has(b.lane)) b.lane++
    group.push(b); end = Math.max(end, b.to)
  }
  close()
  return blocks
}

/** Everything about one day. Minutes are counted from midnight. Pass `now` to count only what's left of today. */
export function dayInfo(day: string, items: Item[], events: Ev[], s: Settings, now?: number): DayInfo {
  const zero = at(day).getTime(), next = at(plus(day, 1)).getTime(), a = s.dayStart * 60, z = s.dayEnd * 60
  const mine = items.filter(i => i.day === day && i.status !== 'Done')
  const todays = events.filter(e => e.start.getTime() < next && e.end.getTime() > zero)
  const min = (d: Date) => { const t = d.getTime(); return t <= zero ? 0 : t >= next ? 1440 : d.getHours() * 60 + d.getMinutes() }
  const blocks: Block[] = todays.filter(e => !e.allDay).map(e => ({ id: e.id, title: e.title, kind: 'event', area: e.area, from: min(e.start), to: Math.max(min(e.end), min(e.start) + 10), lane: 0, lanes: 1, ev: e }))
  for (const i of items) if (i.day === day && i.time) blocks.push({ id: i.id, title: i.title, kind: 'plan', area: i.area, from: toMin(i.time), to: Math.min(1440, toMin(i.time) + lengthOf(i)), lane: 0, lanes: 1, item: i })
  const start = Math.min(z, Math.max(a, now ?? a))
  const spans = join(blocks.filter(b => (b.item ? b.item.status !== 'Done' : b.ev!.busy)).map(b => ({ from: Math.max(start, b.from), to: Math.min(z, b.to) })).filter(b => b.to > b.from))
  const clip = (b: Block[]) => join(b.map(b => ({ from: Math.max(start, b.from), to: Math.min(z, b.to) })).filter(b => b.to > b.from)), meets = clip(blocks.filter(b => b.ev?.busy)).reduce((n, b) => n + b.to - b.from, 0)
  const total = z - start, loose = mine.filter(i => !i.time).reduce((n, i) => n + lengthOf(i), 0), used = spans.reduce((n, b) => n + b.to - b.from, 0) + loose
  return { day, items: mine, allDay: todays.filter(e => e.allDay), blocks: lanes(blocks), spans, open: Math.max(0, total - used), over: Math.max(0, used - total), used, total, share: total ? used / total : 1, meets }
}

/** The day with the most open time up to a deadline. It leaves the last day free when it can. */
export function lightest(today: string, due: string, open: (day: string) => number, need = 30) {
  const last = Math.min(21, Math.max(0, gap(today, due) - 1))
  let best = today, most = -1
  for (let n = 0; n <= last; n++) { const d = plus(today, n), o = open(d); if (o > most + 45) { best = d; most = o } }
  return most >= need || gap(today, due) < 1 ? best : due
}
export const daysFrom = (day: string, n: number) => Array.from({ length: n }, (_, i) => plus(day, i))
export const byDue = (a: Item, b: Item) => a.due.localeCompare(b.due)
export const byTime = (a: Item, b: Item) => (a.time || '99').localeCompare(b.time || '99') || (a.due || '9').localeCompare(b.due || '9')
export const late = (i: Item, today: string) => i.status !== 'Done' && isDate(i.day) && i.day < today

/** The hours to draw: the usual day, stretched when something falls before or after it. */
export function hoursFor(infos: DayInfo[], s: Settings): [number, number] {
  const b = infos.flatMap(i => i.blocks)
  return [Math.min(s.dayStart * 60, ...b.map(x => Math.floor(x.from / 60) * 60)), Math.max(s.dayEnd * 60, ...b.map(x => Math.min(1440, Math.ceil(x.to / 60) * 60)))]
}

/** All-day events to name on this day. One that lasts for days is named once, on the first day in view (and again each Monday when `weekly`). */
export function allDayNames(day: string, info: DayInfo, first: string, today: string, weekly = false) {
  return info.allDay.flatMap(e => {
    const from = iso(e.start), last = plus(iso(new Date(+e.end - 1000)), 0)
    if (last === from) return [e.title]
    return day === from || day === first || (weekly && at(day).getDay() === 1) ? [last === day ? e.title : `${e.title}, until ${dayLabel(last, today).replace(/^(Today|Tomorrow)$/, x => x.toLowerCase())}`] : []
  })
}
