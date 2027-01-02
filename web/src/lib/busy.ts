import { eventHue, hueOf } from './color'
import { at, dayLabel, gap, isDate, iso, plus, toMin } from './dates'
import { comesRound } from './repeat'
import type { Area, Ev, Item, Names, Round, Settings, State } from './types'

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
  if (/\b(gym|workout|tennis|yoga)\b/i.test(t)) return 'Lifestyle'
  return 'Personal'
}

/** What an event's own color is saved under. Every day of a repeating event shares it. */
export const eventKey = (e: { id: string; ext?: string }) => `event:${(e.ext || e.id.split('/')[0]).split('/RID=')[0]}`

export function readEvents(s: State): Ev[] {
  const cals = new Map(s.calendar.calendars.map(c => [c.id, { ...c, ...calendarChoice(c, s.settings) }]))
  const known = new Map<string, { area: Area; hue: string }>() // most events come back every week, so their color is worked out once
  return s.calendar.events.flatMap(e => {
    const c = cals.get(e.calendar)
    if (!c?.show) return []
    const key = eventKey(e), name = `${e.title}\n${c.title}`
    let of = known.get(name)
    if (!of) { const area = eventArea(e.title, c.title, s.names); known.set(name, of = { area, hue: eventHue(e.title, c.title, area, s.names, s.tabs) }) }
    return [{ id: e.id, title: e.title, start: new Date(e.start), end: new Date(e.end), allDay: e.allDay, busy: c.busy && !e.free && !e.allDay && !e.declined, area: of.area, hue: s.colors[key] ? key : of.hue, key, declined: e.declined, reply: e.reply, canReply: e.canReply, place: e.place, calendar: c.title, can: e.can, repeats: e.repeats, guests: e.guests, home: e.calendar }]
  })
}

/** What's on now, or comes next today: an event or a task he has accepted. */
export const nextUp = (d: DayInfo, now: number) => d.blocks.filter(b => b.to > now && b.kind !== 'hint' && b.item?.status !== 'Done' && !b.ev?.declined).sort((a, b) => a.from - b.from)[0]

export const lengthOf = (i: { minutes: number | null }) => i.minutes ?? 30
export interface Span { from: number; to: number }
export interface Block extends Span { id: string; title: string; kind: 'event' | 'plan' | 'hint'; hue: string; lane: number; lanes: number; item?: Item; ev?: Ev; /** A later day of a repeating plan. */ again?: boolean; /** When it really ends, if that's after midnight. */ end?: number; /** What's left after midnight of something that began the evening before. */ tail?: boolean; /** An earlier round of a repeating plan. Its item is already on the next one. */ round?: Round }
/** Finished, so it takes no time from the day any more. */
export const isOver = (b: Block) => !!b.round || b.item?.status === 'Done'
/** What's finished sits where it ended, going back as long as it took. */
const ending = (ended: string, took: number): Span => ({ from: Math.max(0, toMin(ended) - took), to: Math.max(toMin(ended), 5) })
/** A time the planner suggests for a task that has none. Nothing is saved until you keep it. */
export interface Hint { item: Item; day: string; from: number; again: boolean }
export interface Hints { /** The last day the planner plans. */ last: string; on: Map<string, Hint[]>; has: (i: Item, day: string) => boolean }
export interface DayInfo { hints: Hint[]; /** Tasks for this day that no free time was found for. */ loose: Item[]; day: string; items: Item[]; /** Repeating plans that come round again on this day. */ again: Item[]; allDay: Ev[]; blocks: Block[]; spans: Span[]; open: number; used: number; total: number; over: number; share: number; meets: number }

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

const ended = (i: Item) => i.status === 'Done' && !!i.ended && isDate(i.done)
type ByDay = { on: Map<string, Item[]>; did: Map<string, [Item, Round?][]>; rounds: Item[] }
const sorted = new WeakMap<Item[], ByDay>()
/** The tasks by day, those done by the day they were done, and the ones that repeat. Made once for a list, so a day doesn't go through thousands of tasks again. */
function byDay(items: Item[]): ByDay {
  const made = sorted.get(items)
  if (made) return made
  const s: ByDay = { on: new Map(), did: new Map(), rounds: [] }
  const put = <T,>(m: Map<string, T[]>, day: string, x: T) => { const l = m.get(day); if (l) l.push(x); else m.set(day, [x]) }
  for (const i of items) {
    if (i.status === 'Tentative' || (i.status === 'Later' && !i.time)) continue // these wait on the left
    put(s.on, i.day, i)
    if (ended(i)) put(s.did, i.done, [i])
    for (const r of i.log ?? []) put(s.did, r.done, [i, r])
    if (i.repeat && i.status !== 'Done') s.rounds.push(i)
  }
  sorted.set(items, s)
  return s
}

/** Everything about one day. Minutes are counted from midnight. Pass `now` to count only what's left of today. */
export function dayInfo(day: string, items: Item[], events: Ev[], s: Settings, now?: number, hints?: Hints): DayInfo {
  const zero = at(day).getTime(), next = at(plus(day, 1)).getTime(), a = s.dayStart * 60, z = s.dayEnd * 60
  const all = byDay(items), today = iso(new Date()), mine = (all.on.get(day) ?? []).filter(i => i.status !== 'Done')
  const comes = (d: string) => (d >= today ? all.rounds.filter(i => comesRound(i, d)) : []), again = comes(day)
  const todays = events.filter(e => e.start.getTime() < next && e.end.getTime() > zero)
  const min = (d: Date) => { const t = d.getTime(); return t <= zero ? 0 : t >= next ? 1440 : d.getHours() * 60 + d.getMinutes() }
  const blocks: Block[] = todays.filter(e => !e.allDay).map(e => ({ id: e.id, title: e.title, kind: 'event', hue: e.hue, from: min(e.start), to: Math.max(min(e.end), min(e.start) + 10), lane: 0, lanes: 1, ev: e }))
  const named = new Set<string>(), once = (id: string) => { while (named.has(id)) id += '+'; named.add(id); return id } // two rounds can end in the same minute
  for (const [i, r] of all.did.get(day) ?? [])
    blocks.push(r ? { id: once(`${i.id}|${r.ended}`), title: i.title, kind: 'plan', hue: hueOf(i), ...ending(r.ended, r.took), lane: 0, lanes: 1, item: i, round: r }
      : { id: i.id, title: i.title, kind: 'plan', hue: hueOf(i), ...ending(i.ended!, i.took ?? lengthOf(i)), lane: 0, lanes: 1, item: i })
  const timed = (d: string): Block[] => [...(all.on.get(d) ?? []).filter(i => !ended(i)), ...(d === day ? again : comes(d))].filter(i => i.time)
    .map(i => ({ id: i.id, ...(i.day === d ? {} : { again: true }), title: i.title, kind: i.accepted || i.status === 'Done' ? 'plan' : 'hint', hue: hueOf(i), from: toMin(i.time), to: toMin(i.time) + lengthOf(i), lane: 0, lanes: 1, item: i }))
  for (const b of timed(day)) blocks.push(b.to > 1440 ? { ...b, to: 1440, end: b.to } : b)
  // what runs past midnight takes the first hours of the next day too
  for (const b of timed(plus(day, -1))) if (b.to > 1440 && b.kind === 'plan' && !isOver(b)) blocks.push({ ...b, from: 0, to: Math.min(1440, b.to - 1440), tail: true })
  const start = Math.min(z, Math.max(a, now ?? a))
  const spans = join(blocks.filter(b => (b.item ? !isOver(b) : b.ev!.busy)).map(b => ({ from: Math.max(start, b.from), to: Math.min(z, b.to) })).filter(b => b.to > b.from))
  const clip = (b: Block[]) => join(b.map(b => ({ from: Math.max(start, b.from), to: Math.min(z, b.to) })).filter(b => b.to > b.from)), meets = clip(blocks.filter(b => b.ev?.busy)).reduce((n, b) => n + b.to - b.from, 0)
  const here = hints?.on.get(day) ?? [], loose = hints && day > hints.last ? [] : [...mine, ...again].filter(i => !i.time && !hints?.has(i, day))
  const total = z - start, used = [...loose, ...here.map(h => h.item)].reduce((n, i) => n + lengthOf(i), 0) + spans.reduce((n, b) => n + b.to - b.from, 0)
  for (const h of here) blocks.push({ id: h.item.id, ...(h.again && { again: true }), title: h.item.title, kind: 'hint', hue: hueOf(h.item), from: h.from, to: h.from + slotOf(h.item), lane: 0, lanes: 1, item: h.item })
  return { day, hints: here, loose, items: mine, again, allDay: todays.filter(e => e.allDay), blocks: lanes(blocks), spans, open: Math.max(0, total - used), over: Math.max(0, used - total), used, total, share: total ? used / total : 1, meets }
}

/** Short tasks get half an hour, so there's room to read them and a little to spare. */
const slotOf = (i: Item) => Math.max(30, lengthOf(i))
const GYM = 17 * 60, TASKS = 10 * 60, restDay = (i: Item) => i.area === 'Lifestyle' && /\brest\b/i.test(i.title)

/** How many days after today get planned. Whatever comes later waits in the lists on the left. */
export const AHEAD = 3
export const LISTS = ['To do soon', 'To do later', 'Tentative'] as const
export type List = (typeof LISTS)[number]
/** Is it on the calendar already? A time he typed counts on any day, and a day without one only once it's close enough to plan. */
export const planned = (i: Item, today: string, h: Hints) => i.status !== 'Tentative' && (i.time ? isDate(i.day) && i.day >= today : i.status !== 'Later' && ((i.day >= today && i.day <= h.last) || h.has(i, i.day)))
/** Said when a task gets a day that's too far off to plan, and no time. The calendar doesn't show it yet, so this says where it is. */
export const waits = (i: { day: string; time: string; status?: string }, today: string) => (isDate(i.day) && !i.time && i.day > plus(today, AHEAD) && !['Done', 'Tentative'].includes(i.status ?? '') ? '. It waits on the left until it’s three days away' : '')
/** Which list on the left a task waits in while it's not on the calendar. */
export const listOf = (i: Item, today: string): List => (i.status === 'Tentative' ? 'Tentative' : i.status === 'Later' || (isDate(i.day) && gap(today, i.day) > 7) ? 'To do later' : 'To do soon')

const PARTS: Record<string, [number, number]> = { morning: [8 * 60, 12 * 60], afternoon: [12 * 60, 17 * 60], evening: [17 * 60, 24 * 60] }
/** "Due at 10 AM" in the notes ends a task there on the day it's due. */
export function dueAt(notes: string): number {
  const m = /^Due at (midnight|(\d{1,2})(?::(\d\d))? ?([AP])M)/m.exec(notes)
  return !m || m[2] === undefined ? 24 * 60 : (+m[2] % 12 + (m[4] === 'P' ? 12 : 0)) * 60 + +(m[3] ?? 0)
}
const MEALS: Record<string, number> = { breakfast: 9 * 60 + 30, lunch: 13 * 60, dinner: 19 * 60 }
/** "After 2 PM" in the notes comes from "after my 2 o'clock class", which takes about an hour. "After lunch" is one o'clock. */
export function after(notes: string): number {
  const meal = /^After (breakfast|lunch|dinner)$/m.exec(notes)
  if (meal) return MEALS[meal[1]]
  const m = /^After (\d{1,2})(?::(\d\d))? ([AP])M$/m.exec(notes)
  return m ? (+m[1] % 12 + (m[3] === 'P' ? 13 : 1)) * 60 + +(m[2] ?? 0) : 0
}
/** "In the morning" in the notes is when he likes to do it. */
export const partOf = (notes: string) => PARTS[/^In the (morning|afternoon|evening)\b/m.exec(notes)?.[1] ?? '']

/** Finds a free time for every task that has a day or a deadline but no hour. What doesn't fit moves on to the next day with room. */
export function suggest(items: Item[], events: Ev[], s: Settings, today: string, now: number, ahead = AHEAD): Hints {
  const on = new Map<string, Hint[]>(), placed = new Set<string>()
  const open = items.filter(i => !['Done', 'Later', 'Tentative'].includes(i.status) && !i.time && !restDay(i) && (isDate(i.day) || isDate(i.due)))
  const targets = new Map(open.map(i => { const d = [i.day, i.due].filter(isDate).sort()[0]; return [i, d < today ? today : d] })), target = (i: Item) => targets.get(i)!
  const gym = (i: Item) => i.area === 'Lifestyle', z = s.dayEnd * 60, days = new Map<number, Span[]>()
  const startOf = (n: number) => Math.max(s.dayStart * 60, n ? 0 : Math.ceil(now / 15) * 15)
  const takenOn = (n: number) => { if (!days.has(n)) days.set(n, dayInfo(plus(today, n), items, events, s).blocks.filter(b => (b.item ? !isOver(b) : b.ev!.busy)).map(b => ({ from: b.from, to: b.to }))); return days.get(n)! }
  const room = (n: number, from: number, need: number, end = z) => {
    for (const t of join(takenOn(n))) { if (from + need <= t.from) break; if (t.to > from) from = Math.ceil(t.to / 15) * 15 }
    return from + need <= Math.min(end, z) ? from : -1
  }
  /** Puts it on that day if there's room, at the hour he likes when he can. */
  const fit = (item: Item, n: number, again = false, late = false) => {
    const day = plus(today, n), need = slotOf(item), start = Math.max(startOf(n), item.day === day ? after(item.notes) : 0), last = item.due === day && !late ? dueAt(item.notes) : z, part = partOf(item.notes)
    const liked = room(n, Math.max(start, part ? part[0] : gym(item) ? GYM : TASKS), need, Math.min(last, part ? part[1] : z)), from = liked < 0 ? room(n, start, need, last) : liked
    if (from < 0) return false
    takenOn(n).push({ from, to: from + need })
    on.set(day, [...(on.get(day) ?? []), { item, day, from, again }])
    placed.add(item.repeat ? `${item.id}|${again ? day : item.day}` : item.id)
    return true
  }
  let waiting: { item: Item; since: number }[] = []
  for (let n = 0; n <= ahead; n++) {
    const day = plus(today, n)
    waiting = [...waiting.filter(w => n - w.since <= 7), ...open.filter(i => target(i) === day).map(item => ({ item, since: n }))]
    const again = open.filter(i => target(i) !== day && comesRound(i, day))
    if (!waiting.length && !again.length) continue
    const list = [...waiting.map(w => ({ item: w.item, again: false })), ...again.map(item => ({ item, again: true }))]
    list.sort((a, b) => +gym(b.item) - +gym(a.item) || order(a.item.due || '9', b.item.due || '9'))
    for (const { item, again } of list) {
      let done = fit(item, n, again)
      // it's due and this day is full, so an earlier day with room comes before one that's too late
      if (!again && isDate(item.due) && item.due <= day) { for (let e = n - 1; !done && e >= 0; e--) done = fit(item, e); done ||= fit(item, n, false, true) }
      if (done && !again) waiting = waiting.filter(w => w.item !== item)
    }
  }
  return { last: plus(today, ahead), on, has: (i, day) => placed.has(i.repeat ? `${i.id}|${day}` : i.id) }
}

/** The day with the most open time up to a deadline. It leaves the last day free when it can. */
export function lightest(today: string, due: string, open: (day: string) => number, need = 30) {
  const last = Math.min(21, Math.max(0, gap(today, due) - 1))
  let best = today, most = -1
  for (let n = 0; n <= last; n++) { const d = plus(today, n), o = open(d); if (o > most + 45) { best = d; most = o } }
  return most >= need || gap(today, due) < 1 ? best : due
}
/** The most open day that still gets planned, or no day when it doesn't fit in any of them. */
export function soonest(today: string, due: string, open: (day: string) => number, need = 30) {
  const end = plus(today, AHEAD + 1), d = lightest(today, due && due < end ? due : end, open, need)
  return d < end ? d : ''
}
export const daysFrom = (day: string, n: number) => Array.from({ length: n }, (_, i) => plus(day, i))
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0) // enough for dates and times, and much quicker than localeCompare
export const byDue = (a: Item, b: Item) => order(a.due, b.due)
export const byTime = (a: Item, b: Item) => order(a.time || '99', b.time || '99') || order(a.due || '9', b.due || '9')
const byName = new Intl.Collator(undefined, { numeric: true })
const STEP = /^(.+?) (\d+) - /
/** The order to do things in: set times, then deadlines, then what matters most. The steps of one job stay in order. */
export function inOrder(items: Item[]): Item[] {
  const step = new Map(items.map(i => { const m = STEP.exec(i.title); return [i, m ? { job: `${i.project}|${m[1]}`, n: +m[2] } : null] as const }))
  const most = new Map<string, number>()
  for (const [i, s] of step) if (s) most.set(s.job, Math.max(most.get(s.job) ?? 0, i.matters ?? 3))
  const weight = (i: Item) => { const s = step.get(i); return s ? most.get(s.job)! : i.matters ?? 3 }
  const out = [...items].sort((a, b) => byTime(a, b) || weight(b) - weight(a) || byName.compare(a.title, b.title))
  // a later step never comes before an earlier one, whatever their deadlines say
  const jobs = new Map<string, Item[]>()
  for (const i of out) { const s = step.get(i); if (s) jobs.set(s.job, [...(jobs.get(s.job) ?? []), i]) }
  for (const list of jobs.values()) list.sort((a, b) => step.get(a)!.n - step.get(b)!.n)
  return out.map(i => { const s = step.get(i); return s ? jobs.get(s.job)!.shift()! : i })
}
/** The three lists on the left: every open task that isn't on the calendar, by how soon it should be done. The website and the phone both use this, so their lists match. */
export function waiting(items: Item[], today: string, h: Hints): Record<List, Item[]> {
  const left = inOrder(items.filter(i => i.status !== 'Done' && !planned(i, today, h)))
  return Object.fromEntries(LISTS.map(l => [l, left.filter(i => listOf(i, today) === l)])) as Record<List, Item[]>
}
/** Suggested times on a day that he hasn't accepted yet, whether the planner or he picked them. */
export const pending = (info: DayInfo): Hint[] => info.blocks.filter(b => b.kind === 'hint').map(b => ({ item: b.item!, day: info.day, from: b.from, again: !!b.again }))
export const late = (i: Item, today: string) => i.status !== 'Done' && isDate(i.day) && i.day < today

/** The hours to draw: the usual day, stretched when something falls before or after it. */
export function hoursFor(infos: DayInfo[], s: Settings): [number, number] {
  const b = infos.flatMap(i => i.blocks)
  return [Math.min(s.dayStart * 60, ...b.map(x => Math.floor(x.from / 60) * 60)), Math.max(s.dayEnd * 60, ...b.map(x => Math.min(1440, Math.ceil(x.to / 60) * 60)))]
}

/** All-day events to name on this day. One that lasts for days is named once, on the first day in view (and again each Monday when `weekly`). */
export const allDayNames = (...a: Parameters<typeof allDayEvents>) => allDayEvents(...a).map(e => e.name)
export function allDayEvents(day: string, info: DayInfo, first: string, today: string, weekly = false): { name: string; ev: Ev }[] {
  return info.allDay.flatMap(e => {
    const from = iso(e.start), last = plus(iso(new Date(+e.end - 1000)), 0)
    if (last === from) return [{ name: e.title, ev: e }]
    return day === from || day === first || (weekly && at(day).getDay() === 1) ? [{ name: last === day ? e.title : `${e.title}, until ${dayLabel(last, today).replace(/^(Today|Tomorrow)$/, x => x.toLowerCase())}`, ev: e }] : []
  })
}

/** A day's list, in the order things start. */
export const inTime = (blocks: Block[]) => [...blocks].sort((a, b) => a.from - b.from || a.to - b.to)
/**
 * The time a task gets when it's dropped between two others in a day's list: right after the one above, or right before the one below
 * when nothing is above. It always stays between them, even without enough room. Suggestions make way, so they never hold it back.
 */
export function between(above: Span | null, below: (Span & { loose?: boolean }) | null, length: number, dayStart: number, now?: number): number {
  const up = (m: number, by = 15) => Math.ceil(m / by) * by, last = 1440 - 15, low = above ? above.from + 1 : 0, high = below ? below.from - 1 : last
  let at = above ? up(above.to) : below ? (below.loose ? below.from : below.from - length) : Math.max(dayStart, now === undefined ? 0 : up(now))
  if (now !== undefined && at < now && (!below || up(now) < below.from)) at = up(now) // nothing new starts in the past
  if (below?.loose) return Math.min(Math.max(at, low), last)
  if (at > high && above && below) at = above.to <= high ? above.to : up((above.from + below.from) / 2, 5)
  return Math.max(0, Math.min(Math.max(at, low), Math.max(low, high), last))
}
