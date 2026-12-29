import { AHEAD, type DayInfo, type Span } from './busy'
import type { Row } from './compose'
import { fromItem } from './compose'
import { at, fromMin, isDate, plus, toMin } from './dates'
import { findProject } from './parse'
import { AREAS, shortName, type Area, type Item, type Names, type Repeat } from './types'

/** One plan the way the model on this Mac understood it. */
export interface Said { said: string; title: string; place: string; day: string; time: string; part: string; minutes: number; due: string; repeat: string }

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const dated = (day: string) => at(day).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })

/** The ways he can name a day. The model picks one of these, and the date is worked out here. */
export const dayWords = (today: string) => ['today', 'tomorrow', ...WEEK, ...WEEK.map(w => `next ${w}`), 'this week', 'next week', ...Array.from({ length: 45 }, (_, n) => dated(plus(today, n)))]

export function dayFrom(word: string, said: string, today: string): string {
  if (/\b(today|tonight|this (morning|afternoon|evening))\b/i.test(said) && (word === 'today' || word === WEEK[at(today).getDay()])) return today
  if (word === 'today') return today
  if (word === 'tomorrow') return plus(today, 1)
  if (word === 'this week') return 'This week'
  const now = at(today).getDay(), monday = plus(today, (8 - now) % 7 || 7) // of next week
  if (word === 'next week') return monday
  const next = word.startsWith('next '), n = WEEK.indexOf(next ? word.slice(5) : word)
  if (n >= 0) {
    const ahead = (n - now + 7) % 7
    if (next) return plus(monday, (n + 6) % 7)
    return plus(today, ahead || (/\bnext\b/i.test(said) ? 7 : 0))
  }
  for (let i = 0; i < 45; i++) if (dated(plus(today, i)) === word) return plus(today, i)
  return ''
}

const SMALL = new Set('a an the to of for on in at my me i and or with about up go do it this that some be is from by back work finish'.split(' '))
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(w => !SMALL.has(w)).map(w => (w.length > 4 ? w.slice(0, 5) : w)))

/** The task he already has that this plan is about, if most of its words were said. */
export function known(s: Said, items: Item[]): Item | undefined {
  const heard = words(`${s.said} ${s.title}`)
  return items.map(i => { const w = [...words(shortName(i))], hits = w.filter(x => heard.has(x)).length; return { i, hits, share: hits / (w.length || 1) } })
    .filter(x => x.share >= .6 && (x.hits > 1 || x.share === 1)).sort((a, b) => b.share - a.share || b.hits - a.hits)[0]?.i
}

/** An hour he never said is the model's own idea, so it doesn't count. */
const heardHour = (time: string, s: Said, changed: string) => {
  const h = +time.slice(0, 2), named = new RegExp(`\\b(${h % 12 || 12}|${h})(?!\\d)`), mine = words(`${s.said} ${s.title}`)
  const lines = [s.said, ...changed.split(/[.;,\n]/).filter(l => [...words(l)].some(w => mine.has(w)))].join(' ')
  return named.test(lines) || h === 12 && /\b(noon|midday|lunch)\b/i.test(lines)
}

const FROM: Record<string, number> = { morning: 8 * 60, afternoon: 12 * 60, evening: 17 * 60 }, TO: Record<string, number> = { morning: 12 * 60, afternoon: 17 * 60, evening: 24 * 60 }

/** A correction sometimes comes back as a second copy of the same plan. The later one says when. */
function once(plans: Said[], changed: string): Said[] {
  const out: Said[] = [], fixed = !/^\W*none\W*$/i.test(changed)
  for (const s of plans) {
    const n = out.findIndex(o => o.title.trim().toLowerCase() === s.title.trim().toLowerCase() && (o.day === s.day && o.time === s.time || fixed && (o.day === s.day || !s.day)))
    if (n < 0) out.push(s)
    else out[n] = { ...out[n], said: `${out[n].said} ${s.said}`, time: s.time || out[n].time, due: s.due || out[n].due }
  }
  return out
}

/** What he said as rows to check. Plans without an hour get a free one, around his calendar and each other. */
export function fromSpeech(plans: Said[], changed: string, items: Item[], names: Names, today: string, now: number, hours: { dayStart: number; dayEnd: number }, info: (day: string) => Pick<DayInfo, 'blocks' | 'open'>): Row[] {
  const used = new Set<string>(), mine = new Map<string, Span[]>()
  const rows = once(plans.filter(s => s.title.trim()), changed).map((s): Row & { part: string } => {
    const item = known(s, items.filter(i => !used.has(i.id)))
    if (item) used.add(item.id)
    let day = s.day ? dayFrom(s.day, s.said, today) : '', due = s.due ? dayFrom(s.due, s.said, today) : ''
    if (!isDate(due)) due = ''
    const time = s.time && heardHour(s.time, s, changed) ? s.time : ''
    if (time && !isDate(day)) day = today
    const found = findProject(s.said, names), area = AREAS.find(a => a === s.place)
    const place = found.area ? { area: found.area, project: found.project } : area ? { area, project: '' }
      : names.courses.includes(s.place) ? { area: 'Classes' as Area, project: s.place } : names.lifestyle?.includes(s.place) ? { area: 'Lifestyle' as Area, project: s.place } : { area: 'Projects' as Area, project: s.place }
    if (item) return { ...fromItem(item), day: day || item.day, time: time || (day && day !== item.day ? '' : item.time), due: due || item.due, minutes: s.minutes, part: s.part }
    return { title: s.title.trim(), ...place, day, time, minutes: s.minutes, due, repeat: s.repeat as Repeat, notes: '', picked: false, part: s.part }
  })
  const take = (r: Row) => { if (isDate(r.day) && r.time) mine.set(r.day, [...(mine.get(r.day) ?? []), { from: toMin(r.time), to: toMin(r.time) + (r.minutes ?? 30) }]) }
  rows.forEach(take)
  const free = (day: string, need: number, part: string) => {
    const busy = [...info(day).blocks.filter(b => b.kind !== 'hint' && (b.item ? b.item.status !== 'Done' : b.ev!.busy)), ...(mine.get(day) ?? [])]
    const room = (from: number, to: number) => {
      from = Math.max(from, hours.dayStart * 60, day === today ? Math.ceil(now / 15) * 15 : 0)
      for (const b of busy.sort((a, b) => a.from - b.from)) { if (from + need <= b.from) break; if (b.to > from) from = Math.ceil(b.to / 15) * 15 }
      return from + need <= Math.min(to, hours.dayEnd * 60) ? from : -1
    }
    if (FROM[part]) return room(FROM[part], TO[part])
    const liked = room(10 * 60, 24 * 60)
    return liked < 0 ? room(0, 24 * 60) : liked
  }
  return rows.map(({ part, ...r }) => {
    if (r.time) return r
    const need = r.minutes ?? 30, end = plus(today, AHEAD), last = r.due && r.due >= today && r.due < end ? r.due : end
    const days = isDate(r.day) ? [r.day] : Array.from({ length: 45 }, (_, n) => plus(today, n)).filter(d => d <= last)
    const load = (d: string) => info(d).open - (mine.get(d) ?? []).reduce((n, b) => n + b.to - b.from, 0)
    const picked = !isDate(r.day)
    if (picked) days.sort((a, b) => load(b) - load(a))
    for (const day of days) { const from = free(day, need, part); if (from >= 0) { const x = { ...r, day, time: fromMin(from), picked }; take(x); return x } }
    return r
  })
}
