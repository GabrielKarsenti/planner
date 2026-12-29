/** The planner's own rules, for the iPhone app and its widgets. Built into iPhone/Both/rules.js by `npm run phone`, so the phone suggests the same times as the Mac. */
import { format } from 'date-fns'
import { AHEAD, allDayEvents, dayInfo, hoursFor, inOrder, late, listOf, planned, readEvents, suggest, type DayInfo } from '../lib/busy'
import { hueOf } from '../lib/color'
import { at, clock, dayLabel, dueLabel, fromMin, gap, isDate, iso, plus, short } from '../lib/dates'
import { shortName, under, type Item, type State } from '../lib/types'

export interface Row {
  /** One line on a screen. The same task can come round on several days. */
  key: string
  /** The note it belongs to. Empty for an event. */
  id: string
  /** `hint` is a suggested time he hasn't accepted. `loose` is a task for this day that no free time was found for. `list` waits without a time. */
  kind: 'event' | 'plan' | 'hint' | 'loose' | 'list' | 'done'
  title: string; under: string; group: string; color: string
  /** Seconds since 1970, or 0 without a time. */
  from: number; to: number
  clock: string; span: string
  day: string; dayName: string; time: string; due: string; dueName: string; late: boolean
  minutes: number; repeats: string; again: boolean; accepted: boolean; status: string; open: boolean; notes: string; place: string
  /** The day and time in the note itself, which can differ from where a suggestion lands. The Mac checks an edit against them. */
  wasDay: string; wasTime: string
  /** Made on this phone and not on the Mac yet. */
  waiting: boolean
  /** Things at the same time stand side by side: which place this one takes, and how many there are. */
  lane: number; lanes: number
  /** "5 to 6:15 PM" */
  range: string
  /** An event that leaves the time open. */
  quiet: boolean
}
export interface Day { day: string; name: string; date: string; short: string; number: string; allDay: { title: string; color: string }[]; rows: Row[]
  /** Finished tasks that still have their place on the calendar. */
  done: Row[]
  /** Deadlines with nothing planned before them, named above the hours like on the Mac. */
  dues: Row[]
  /** How much of the day calendar events and tasks fill, from 0 to 1. */
  meets: number; plans: number; over: boolean; room: string
  suggested: number; events: number; tasks: number; free: string }
export interface Plan { at: number; today: string; date: string; days: Day[]; /** The hours to draw, in minutes. */ hours: [number, number]; soon: Row[]; later: Row[]; tentative: Row[]; due: Row[]; done: Row[] }
export interface Alert { id: string; at: number; title: string; body: string; kind: 'start' | 'repeat' | 'due' | 'brief'; item: string; day: string }
export interface Prefs { starts: boolean; lead: number; suggested: boolean; brief: boolean; briefAt: string; due: boolean; dueAt: string }
export type PhoneOp = { op: 'create' | 'update' | 'finish' | 'delete'; id?: string; fields?: Record<string, unknown>; changes?: Record<string, unknown>; was?: Record<string, unknown> }

export const NEW = 'new/'
const GREY = '#8a8f98', LONGEST = 7
const hm = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`
const room = (i: DayInfo) => (i.over > 0 ? `${hm(i.over)} over` : i.open < 15 ? 'Full' : `${hm(i.open)} free`)
const range = (a: number, b: number) => `${clock(fromMin(a)).replace(a < 720 === b < 720 ? / [AP]M$/ : /$^/, '')} to ${clock(fromMin(b % 1440))}`
const secs = (day: string, min: number) => { const d = at(day); return Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime() / 1000) }

/** Shows a change at once, before the Mac has it. */
export function apply(s: State, waiting: { key: string; ops: PhoneOp[] }[], today = iso(new Date())): State {
  if (!waiting.length) return s
  let items = s.items
  for (const { key, ops } of waiting) ops.forEach((o, n) => {
    if (o.op === 'create') return void (items = [...items, { ...BLANK, ...(o.fields as Partial<Item>), id: `${NEW}${key}-${n}` }])
    items = items.flatMap(i => {
      if (i.id !== o.id) return [i]
      if (o.op === 'delete') return []
      if (o.op === 'update') return [{ ...i, ...(o.changes as Partial<Item>), ...(o.changes?.status === 'Done' && { done: today }) }]
      if (i.kind === 'open' || !i.repeat) return [{ ...i, status: 'Done', done: today }]
      const start = isDate(i.day) ? i.day : today; let next = step(start, i.repeat, at(start).getDate())
      while (next <= today) next = step(next, i.repeat, at(start).getDate())
      return [{ ...i, day: next, ...(i.due && { due: plus(i.due, gap(start, next)) }) }]
    })
  })
  return { ...s, items }
}
const BLANK: Item = { id: '', kind: 'plan', title: '', status: 'To do', area: 'Personal', project: '', day: '', time: '', minutes: null, size: '', due: '', repeat: '', next: '', chat: '', notes: '', path: '', done: '', source: '', took: null, tookGuess: false, guessed: false, accepted: '', tab: '' }
/** The next day of a repeating task, the way server.py works it out. */
function step(d: string, repeat: Item['repeat'], monthday: number): string {
  if (repeat === 'Daily') return plus(d, 1)
  if (repeat === 'Every 3 days') return plus(d, 3)
  if (repeat === 'Weekly') return plus(d, 7)
  if (repeat === 'Weekdays') { do d = plus(d, 1); while ([0, 6].includes(at(d).getDay())); return d }
  const first = new Date(at(d).getFullYear(), at(d).getMonth() + 1, 1), last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return iso(new Date(first.getFullYear(), first.getMonth(), Math.min(monthday, last)))
}

export function reader(s: State) {
  const events = readEvents(s), color = (hue: string) => { const c = s.colors[hue]?.color; return c && /^#[0-9a-f]{6}$/i.test(c) ? c : GREY }
  function row(i: Item, today: string, x: Partial<Row> = {}): Row {
    const hue = hueOf(i, s.tabs), min = i.minutes ?? 30
    return {
      key: i.id, id: i.id, kind: 'list', title: shortName(i), under: under(i), group: hue, color: color(hue), from: 0, to: 0, clock: '', span: '',
      day: isDate(i.day) ? i.day : '', dayName: isDate(i.day) ? dayLabel(i.day, today) : '', time: i.time, due: i.due, dueName: isDate(i.due) ? dueLabel(i.due, today) : '', late: (isDate(i.due) && i.due < today) || late(i, today),
      minutes: min, repeats: i.repeat, again: false, accepted: !!i.accepted, status: i.status, open: i.kind === 'open', notes: i.notes, place: '', wasDay: i.day, wasTime: i.time, waiting: i.id.startsWith(NEW), lane: 0, lanes: 1, range: '', quiet: false, ...x,
    }
  }
  function plan(now: Date, count = LONGEST): Plan {
    const today = iso(now), min = now.getHours() * 60 + now.getMinutes(), hints = suggest(s.items, events, s.settings, today, min), info = new Map<string, DayInfo>()
    const look = (d: string) => { if (!info.has(d)) info.set(d, dayInfo(d, s.items, events, s.settings, d === today ? min : undefined, hints)); return info.get(d)! }
    const days = Array.from({ length: Math.min(count, LONGEST) }, (_, n): Day => {
      const day = plus(today, n), d = look(day)
      const blocks = d.blocks.filter(b => !b.ev?.declined).map((b): Row => {
        const x = { key: `${b.id}|${day}`, from: secs(day, b.from), to: secs(day, b.to), clock: clock(fromMin(b.from)), span: short(b.to - b.from), again: !!b.again, lane: b.lane, lanes: b.lanes, range: range(b.from, b.to), quiet: !!b.ev && !b.ev.busy }
        if (b.item) return row(b.item, today, { ...x, kind: b.item.status === 'Done' ? 'done' : b.kind === 'plan' ? 'plan' : 'hint', day, dayName: dayLabel(day, today), time: fromMin(b.from) })
        return { ...x, id: '', kind: 'event', title: b.title, under: '', group: b.hue, color: color(b.hue), day, dayName: dayLabel(day, today), time: fromMin(b.from), due: '', dueName: '', late: false, minutes: b.to - b.from, repeats: '', accepted: true, status: '', open: false, notes: '', place: b.ev!.place ?? '', wasDay: '', wasTime: '', waiting: false }
      })
      const timed = blocks.filter(r => r.kind !== 'done'), total = Math.max(d.total, d.used, 1)
      timed.sort((a, b) => a.from - b.from || a.to - b.to)
      const loose = inOrder(d.loose).map(i => row(i, today, { key: `${i.id}|${day}`, kind: 'loose', day, dayName: dayLabel(day, today), again: i.day !== day && !!i.repeat }))
      return {
        day, name: dayLabel(day, today), date: format(at(day), 'EEEE, MMM d'), short: format(at(day), 'EEE'), number: format(at(day), 'd'), allDay: allDayEvents(day, d, today, today).filter(e => !e.ev.declined).map(e => ({ title: e.name, color: color(e.ev.hue) })), rows: [...timed, ...loose],
        done: blocks.filter(r => r.kind === 'done'), meets: d.meets / total, plans: (d.used - d.meets) / total, over: d.over > 0, room: room(d),
        // the same rule as the day heads on the Mac: only when nothing on the calendar comes before it
        dues: s.items.filter(i => i.status !== 'Done' && i.due === day && i.status !== 'Tentative' && i.day !== day && !(i.time && i.day < day) && ![...hints.on].some(([x, hs]) => x <= day && hs.some(h => h.item.id === i.id))).map(i => row(i, today, { key: `due|${i.id}` })),
        suggested: timed.filter(r => r.kind === 'hint').length, events: timed.filter(r => r.kind === 'event').length, tasks: loose.length + timed.filter(r => r.id).length, free: short(Math.max(0, d.open)),
      }
    })
    const open = s.items.filter(i => i.status !== 'Done'), waiting = open.filter(i => !planned(i, today, hints)), list = (l: string) => inOrder(waiting.filter(i => listOf(i, today) === l)).map(i => row(i, today))
    return {
      at: Math.round(+now / 1000), today, date: format(now, 'EEEE, MMM d'), days, hours: hoursFor(days.map(d => look(d.day)), s.settings), soon: list('To do soon'), later: list('To do later'), tentative: list('Tentative'),
      due: open.filter(i => isDate(i.due) && i.status !== 'Tentative' && gap(today, i.due) <= 14).sort((a, b) => a.due.localeCompare(b.due) || (b.matters ?? 3) - (a.matters ?? 3)).map(i => row(i, today)),
      done: s.items.filter(i => i.status === 'Done' && i.done === today).map(i => row(i, today, { kind: 'done' })),
    }
  }
  return { plan }
}

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const listed = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '')

/** Every reminder for the coming week. The phone sets them itself, so they arrive even when the Mac sleeps. */
export function alerts(p: Plan, prefs: Prefs, now: Date): Alert[] {
  const out: Alert[] = [], soon = +now / 1000 + 20
  const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3)
  p.days.forEach((d, n) => {
    if (prefs.starts) for (const r of d.rows) {
      if (!(r.kind === 'plan' || (prefs.suggested && r.kind === 'hint')) || r.waiting) continue
      const until = clock(new Date(r.to * 1000)), lead = prefs.lead > 0 ? `In ${prefs.lead} min, ` : ''
      out.push({ id: `start|${r.key}`, at: r.from - prefs.lead * 60, title: r.title, body: `${lead}${r.clock} to ${until}${r.group && r.group !== r.title ? ` · ${r.group}` : ''}${r.kind === 'hint' ? ' · Suggested' : ''}${r.dueName ? `\n${r.dueName}` : ''}`, kind: r.repeats ? 'repeat' : 'start', item: r.id, day: d.day })
    }
    if (prefs.brief) {
      const first = d.rows.find(r => r.from), due = p.due.filter(r => r.due === d.day).map(r => r.title), say: string[] = []
      if (first) say.push(`First: ${first.title} at ${first.clock}.`)
      if (due.length) say.push(`Due today: ${listed(due)}.`)
      if (d.allDay.length) say.push(`${listed(d.allDay.map(e => e.title))}.`)
      const counts = [d.tasks && some(d.tasks, 'task'), d.events && some(d.events, 'event')].filter(Boolean).join(' and ')
      if (counts || due.length) out.push({ id: `brief|${d.day}`, at: secs(d.day, minutes(prefs.briefAt)), title: counts ? `Today: ${counts}` : 'Due today', body: counts ? say.join(' ') || `${d.free} free.` : `${listed(due)}.`, kind: 'brief', item: '', day: d.day })
    }
    const next = plus(d.day, 1), due = prefs.due ? p.due.filter(r => r.due === next && !r.waiting) : []
    if (due.length) out.push({ id: `due|${next}`, at: secs(d.day, minutes(prefs.dueAt)), title: due.length === 1 ? 'Due tomorrow' : `${due.length} things due tomorrow`, body: listed(due.map(r => r.title)), kind: due.length === 1 ? 'due' : 'brief', item: due.length === 1 ? due[0].id : '', day: n ? d.day : p.today })
  })
  return out.filter(a => a.at > soon).sort((a, b) => a.at - b.at).slice(0, 60)
}
/** What the widgets show: today and tomorrow, now and at each moment something starts or ends, then the next mornings in case the Mac sleeps.
 *  A widget may only use 30 MB, too little for these rules, so the Mac or the app draws this up for it. */
export function picture(p: { plan: (now: Date, days?: number) => Plan }, prefs: Prefs, now: Date) {
  const morning = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getTime(), t = now.getTime(), first = p.plan(now)
  const edges = [...new Set(first.days[0].rows.filter(r => r.time).flatMap(r => [r.from * 1000, r.to * 1000]))].filter(e => e > t && e < morning(1)).sort((a, b) => a - b).slice(0, 5)
  const bare = (r: Row): Row => ({ ...r, notes: '' })
  const slim = (x: Plan): Plan => ({ ...x, soon: [], later: [], tentative: [], done: x.done.map(bare), due: x.due.map(bare), days: x.days.slice(0, 2).map((d, n) => ({ ...d, rows: (n ? d.rows.filter(r => r.time).slice(0, 1) : d.rows).map(bare), done: [], dues: [] })) })
  return { plans: [slim(first), ...[...edges, morning(1), morning(2), morning(3)].map(e => slim(p.plan(new Date(e), 2)))], reminders: alerts(first, prefs, now) }
}

export { AHEAD }
