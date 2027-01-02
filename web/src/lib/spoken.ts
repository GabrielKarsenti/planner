import { after, AHEAD, dueAt, soonest, type DayInfo, type Span } from './busy'
import type { Row } from './compose'
import { fromItem } from './compose'
import { at, fromMin, isDate, plus, toMin } from './dates'
import { figures } from './figures'
import { daysIn, evening, findProject, read } from './parse'
import { AREAS, shortName, type Area, type Item, type Names, type Repeat } from './types'

/** One plan the way the model on this Mac understood it. */
export interface Said { said: string; title: string; place: string; day: string; time: string; part: string; minutes: number; due: string; repeat: string }

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const dated = (day: string) => at(day).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })

const COUNTS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** The ways he can name a day. The model picks one of these, and the date is worked out here. */
export const dayWords = (today: string) => ['today', 'tomorrow', 'the day after tomorrow', ...WEEK, ...WEEK.map(w => `next ${w}`), 'this week', 'this weekend', 'next week', 'next weekend', ...COUNTS.map(n => `in ${n} days`), 'in a week', 'in two weeks', 'in three weeks', 'in four weeks', ...Array.from({ length: 45 }, (_, n) => dated(plus(today, n)))]

export function dayFrom(word: string, said: string, today: string): string {
  if (/\b(today|tonight|this (morning|afternoon|evening))\b/i.test(said) && (word === 'today' || word === WEEK[at(today).getDay()])) return today
  if (word === 'today') return today
  if (word === 'tomorrow') return plus(today, 1)
  if (word === 'the day after tomorrow') return plus(today, 2)
  if (word === 'this week') return 'This week'
  const now = at(today).getDay(), monday = plus(today, (8 - now) % 7 || 7) // of next week
  if (word === 'next week') return monday
  if (word === 'this weekend') return now === 0 ? today : plus(today, 6 - now)
  if (word === 'next weekend') return plus(monday, 5)
  const count = /^in (\w+) (day|week)s?$/.exec(word)
  if (count) return plus(today, (COUNTS.indexOf(count[1]) + 2) * (count[2] === 'week' ? 7 : 1)) // "a" isn't in the list, so "a week" is 1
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

// what he does with a task rather than which one it is
const VERBS = /^(?:move|push|change?|resch|sched|plan|start|begin|conti|keep|finis|compl|need|want|have|get|take|put|make|sure|task|email|reply|respo|answe|messa|text|write|send)$/
/** The task he already has that this plan is about. Its project's name says nothing about which task it is, and a word or number of its own makes it another task. */
export function known(s: Said, items: Item[]): Item | undefined {
  const title = [...words(s.title)].filter(w => !VERBS.test(w)), heard = words(`${s.said} ${s.title}`)
  return items.map(i => {
    const name = [...words(shortName(i))].filter((w, _, all) => all.length < 2 || !VERBS.test(w)), place = words(i.project), own = name.filter(w => !place.has(w))
    const hits = own.filter(w => heard.has(w)).length, all = name.length > 0 && name.every(w => heard.has(w))
    return { i, hits, share: all ? 1 : hits / (own.length || 1), same: title.every(w => name.includes(w) || place.has(w)) && (all || hits > 1 && hits >= own.length * .6) }
  }).filter(x => x.same).sort((a, b) => b.share - a.share || b.hits - a.hits || ((a.i.due || a.i.day || '9') < (b.i.due || b.i.day || '9') ? -1 : 1))[0]?.i
}

/** The parts of his corrections that are about this plan. */
const about = (s: Said, changed: string) => { const mine = words(`${s.said} ${s.title}`); return changed.split(/;|,|\n|(?<![ap]\.?m)\.(?=\s|$)/i).filter(l => [...words(l)].some(w => mine.has(w))) }
const HOURS = 'twelve one two three four five six seven eight nine ten eleven'.split(' ')
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
/** Numbers that aren't hours: "20 minutes", "5 miles", "chapter 5", "January 20". */
const OTHER = new RegExp(`\\b(?:\\d+(?:\\.\\d+)?|${HOURS.join('|')})[\\s-]*(?:%|(?!(?:${WEEK.join('|')})s?\\b)(?:min|hour|hr|day|week|month|year|mile|page|percent)\\w*|(?!(?:${WEEK.join('|')})s\\b)[a-z]{3,}s\\b)|\\b(?:${MONTHS}|chapter|page|problem|set|section|part|unit|lab|question|number|room|step|quiz|exam|test|homework|hw|assignment|lecture|[a-z]{2,} ?[a-z]* (?=\\d{3}))\\s*#?\\d+(?![\\d:])`, 'gi')
/** An hour he never said is the model's own idea, so it doesn't count. */
const heardHour = (time: string, lines: string) => {
  const h = +time.slice(0, 2), m = time.slice(3)
  lines = lines.replace(OTHER, '·')
  return new RegExp(`\\b(?:${h % 12 || 12}|${h}|${HOURS[h % 12]})${m === '00' ? '(?::00)?(?![:.]?\\d)' : `[:. ]?${m}(?!\\d)`}\\b`, 'i').test(lines) || h === 12 && m === '00' && /\b(noon|midday|lunch)\b/i.test(lines)
}
/** A part of the day he named, and not as part of a deadline ("by tomorrow evening"). */
const heardPart = (lines: string) => /\b(?:mornings?|afternoons?|evenings?|tonight|nights?|breakfast|lunch|dinner|bed(?:time)?|noon|midday|early|late|after (?:class|school|work|practice))\b/i.test(lines.replace(/\b(?:by|before|due|until)\b[^,.;]*?\b(?:morning|afternoon|evening|night|noon)\b/gi, ''))
/** The model sometimes takes "at 6" for dawn. */
const fixHour = (time: string, lines: string) => { const h = +time.slice(0, 2), am = new RegExp(`\\b(?:${h}|${HOURS[h % 12]})(?::\\d\\d| \\w+)?\\s*a\\.?m\\b`, 'i').test(lines); return fromMin((am ? h : evening(h, lines)) * 60 + +time.slice(3)) }

const SPLIT = /\s*[,;]\s*(?:(?:and|but|then|so|or)\b\s*)*|\s+(?:and|then|but)\s+(?:then\s+)?/gi
/** How a part starts that adds to what he just said, like "which is due Monday" or "probably two hours". Anything else is something new. */
const ADDS = new RegExp(`^(?:(?:${WEEK.join('|')}|today|tomorrow|tonight|next|this|the day|on|at|by|before|until|from|for|due|which|that|it|probably|maybe|about|like|around|no|not|or|actually|wait|sorry|i mean|um|uh|(?:do|make|put|move|call) it)\\b|\\d)`, 'i')
const NOT = /\b(?:not|never|no|(?:do|wo|ca|is|are)n.?t)\b/i
type Heard = Said & { whole?: boolean }
/** The model often copies the whole sentence for each plan in it, so "sleep in and then go to the gym at 11" would put both at 11. Each plan keeps the part its title comes from, with what leads up to it and what he adds after it. */
function share(plans: Said[], ref: Date): Heard[] {
  const out: Heard[] = [...plans], groups = new Map<string, number[]>()
  plans.forEach((p, n) => { const k = p.said.trim().toLowerCase(); groups.set(k, [...(groups.get(k) ?? []), n]) })
  for (const group of groups.values()) {
    const said = plans[group[0]].said, gaps = [...said.matchAll(SPLIT)], parts = [...gaps, null].map((g, i) => ({ a: i ? gaps[i - 1].index + gaps[i - 1][0].length : 0, b: g ? g.index : said.length })).filter(p => p.b > p.a), part = (i: number) => said.slice(parts[i].a, parts[i].b)
    if (parts.length < 2) continue
    const whose: (number | undefined)[] = parts.map(() => undefined), heard = parts.map((_, i) => words(part(i)))
    const hits = (n: number, i: number) => [...words(plans[n].title)].filter(w => heard[i].has(w)).length
    if (group.length < 2) {
      // one plan, and then something else with a day of its own ("finish the slides tonight and send them tomorrow")
      const first = parts.reduce((best, _, i) => (hits(group[0], i) > hits(group[0], best) ? i : best), 0), next = parts.findIndex((_, i) => i > first && !ADDS.test(part(i)) && !hits(group[0], i) && daysIn(part(i), ref).length > 0)
      // "I'm not going to the gym tomorrow, but I need to …" starts after the part he isn't doing
      const skip = parts.reduce((last, _, i) => (i < first && NOT.test(part(i)) ? i + 1 : last), 0), stop = next > 0 && daysIn(said.slice(parts[skip].a, parts[next].a), ref).length > 0
      if (skip || stop) out[group[0]] = { ...plans[group[0]], said: said.slice(parts[skip].a, stop ? parts[next - 1].b : said.length), whole: stop }
      continue
    }
    for (const n of group) {
      const best = parts.map((_, i) => i).filter(i => whose[i] === undefined && hits(n, i) > 0).sort((a, b) => hits(n, b) - hits(n, a) || a - b)[0]
      if (best !== undefined) whose[best] = n
    }
    const left = group.filter(n => !whose.includes(n)), open = parts.map((_, i) => i).filter(i => whose[i] === undefined && !ADDS.test(part(i)))
    if (left.length === 1 && open.length === 1) whose[open[0]] = left[0]
    if (group.some(n => !whose.includes(n))) continue
    parts.forEach((_, i) => {
      if (whose[i] !== undefined) return
      // "…, and Sunday, I do laundry": that day leads up to the next thing
      const leads = !whose.slice(0, i).some(w => w !== undefined) || i + 1 < parts.length && ADDS.test(part(i)) && daysIn(part(i), ref).length > 0 && /^(?:i|we|let)\b/i.test(part(i + 1))
      whose[i] = leads ? whose.slice(i).find(w => w !== undefined) : whose[i - 1]
    })
    for (const n of group) out[n] = { ...plans[n], said: said.slice(parts[whose.indexOf(n)].a, parts[whose.lastIndexOf(n)].b) }
  }
  return out
}

/** What he said around each plan. The model often copies only the middle ("fix my bike") and leaves out "this weekend I want to". */
export const around = (text: string, plans: Pick<Heard, 'said' | 'whole'>[]) => places(text, plans).map(p => p.wide)
/** The same with the whole sentence, which says which days could be meant. */
function places(text: string, plans: Pick<Heard, 'said' | 'whole'>[]): { wide: string; line: string }[] {
  const bits = (s: string) => [...s.matchAll(/[\p{L}\p{N}]+/gu)].map(m => ({ w: m[0].toLowerCase(), a: m.index, b: m.index + m[0].length }))
  const all = bits(text), spots: { n: number; a: number; b: number }[] = []
  let from = 0
  plans.forEach((p, n) => {
    const own = bits(p.said).map(x => x.w), find = (k: number) => { for (; k + own.length <= all.length; k++) if (own.every((w, j) => all[k + j].w === w)) return k; return -1 }
    if (!own.length) return
    const k = find(from) >= 0 ? find(from) : find(0)
    if (k < 0) return
    spots.push({ n, a: all[k].a, b: all[k + own.length - 1].b }); from = k + own.length
  })
  spots.sort((x, y) => x.a - y.a)
  const stops = [0, ...[...text.matchAll(/(?<!\b[AaPp]\.[Mm])[.!?]+(?=\s|$)|(?<=\b[AaPp]\.[Mm])\.(?=\s+[A-Z]|\s*$)|\n/g)].map(m => m.index + m[0].length), text.length], out = plans.map(p => ({ wide: p.said, line: p.said }))
  spots.forEach(({ n, a, b }, i) => {
    // what stands between two plans is split where he goes on to the next one
    const cut = (x: number, y: number) => { const m = /[,;]|\b(?:and|then|but)\b/i.exec(text.slice(x, y)); return m ? x + m.index : y }
    const before = spots[i - 1], after = spots[i + 1], start = stops.filter(x => x <= a).at(-1)!, end = stops.find(x => x >= b) ?? text.length
    // "I'm not going to the gym tomorrow, but I need to …": that day is about something else
    const said = text.slice(start, a), turn = [...said.matchAll(/\bbut\b|;/gi), ...(NOT.test(said) ? said.matchAll(/,/g) : [])].map(m => start + m.index + m[0].length)
    const lead = before && before.b > start ? Math.min(a, cut(before.b, a)) : Math.max(start, ...turn), tail = plans[n].whole ? b : after && after.a < end ? Math.max(b, cut(b, after.a)) : end
    out[n] = { wide: text.slice(Math.max(lead, 0), tail).replace(/^[\s,;.]+/, '').trim() || plans[n].said, line: text.slice(start, end).trim() }
  })
  return out
}

const DEADLINE = /\b(?:due|deadline|by|before|until|no later than|(?:has|have|needs?) to be (?:done|finished|ready|in|submitted|turned in))\b/i
/** What he has to have said for it to happen again and again. */
const AGAIN: Record<string, RegExp> = {
  Daily: /\b(?:every|each) (?:single )?(?:day|morning|afternoon|evening|night)\b|\b(?:daily|nightly)\b/i, 'Every 3 days': /\b(?:3|three) days\b|\b(?:3rd|third) day\b/i, Weekdays: /\bweek(?:day|night)s?\b|\bmonday (?:through|thru|to) friday\b/i,
  Weekly: /\b(?:every|each|once a|per) week\b|\bweekly\b|\b(?:every|each) \w+day\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b/i, Monthly: /\b(?:every|each|once a|per) month\b|\bmonthly\b/i,
}
const ODD = /\bevery\s+(?:other|second|few|couple(?: of)?|two|2|four|4|five|5|six|6|ten|10)\s+\w+/i

/** When he wants to do it. His own words decide, and the model's reading fills in what they leave open. */
function when(s: Said, wide: string, line: string, changed: string, text: string, ref: Date, names: Names, today: string) {
  const own = read(s.said, ref, names), more = read(wide, ref, names), from = own.some(d => d.named || d.due) ? own : more, d = from[0]
  const lines = about(s, changed), fixed = lines.length > 0, all = [wide, s.said, ...lines].join(' '), heard = figures(all, today)
  // a day only counts when he said it in that sentence, or anywhere if the sentence has none, because the model sometimes fills one in
  const near = daysIn(`${line} ${changed}`, ref), told = `${near.length ? line : text || all} ${changed}`, named = near.length ? near : daysIn(told, ref), low = told.toLowerCase(), day1 = (w: string) => { const d = w ? dayFrom(w, all, today) : ''; return d && (low.includes(w.toLowerCase().replace(/^next (?=\w+day$)/, '')) || named.includes(d)) ? d : '' }
  const until = DEADLINE.test(`${all} ${line}`) ? day1(s.due) : ''
  let guess = day1(s.day)
  let due = d.due, day = d.named ? d.day : '', time = own[0].time || d.time
  if (until && (!due || fixed)) { due = until; if (day === due) day = '' }
  if (!isDate(due)) due = ''
  if (!guess && s.day && !day) guess = near.find(x => !due || x < due) ?? ''
  if (due && guess > due) guess = ''
  // his correction counts over what he said first, and only the model follows those
  if (fixed && guess && (guess !== due || daysIn(line, ref).filter(x => x === guess).length > 1)) day = guess
  else if (!day && guess && (!due || guess !== due && near.includes(guess))) day = guess
  else if (d.named && guess && guess !== day && own === more && daysIn(s.said, ref).length > 1 && daysIn(s.said, ref).includes(guess)) day = guess
  if (s.time && (fixed || !time) && heardHour(s.time, heard) && !(d.due && toMin(s.time) % 720 === dueAt(d.notes) % 720) && toMin(s.time) + 60 !== after(d.notes)) time = fixHour(s.time, heard)
  if (!day && d.repeat && time && time === d.time) day = d.day
  if (time && !isDate(day)) day = toMin(time) > ref.getHours() * 60 + ref.getMinutes() ? today : plus(today, 1)
  const odd = ODD.exec(all), repeat = d.repeat || (!odd && AGAIN[s.repeat]?.test(all) ? s.repeat as Repeat : '')
  const notes = [d.notes, odd && !d.repeat ? `${odd[0][0].toUpperCase()}${odd[0].slice(1)}` : ''].filter(Boolean).join('\n')
  const days = from.length > 1 && !fixed ? from.map(x => x.day) : [day]
  const part = /^In the (\w+)/m.exec(d.notes)?.[1] ?? (heardPart([wide, s.said, ...lines].join(' ')) ? s.part : '')
  return { days, time, due, repeat, notes, part, minutes: own[0].minutes ?? d.minutes }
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

const SKIP = new RegExp(`[\\s,.;]*(?:\\b(?:but|and|oh|wait|no|actually|never ?mind|sorry)\\b[\\s,.]*)*\\b(?:skip|drop|cancel|scratch|forget|take off|not(?: on)?)\\s+(?:on\\s+)?(${WEEK.join('|')}|today|tomorrow)\\b(?!['’]s)`, 'gi')
/** “Gym on Monday and Tuesday. Actually skip Tuesday.” Takes the last part out, and says which days don't count. Only for a day he had already named. */
function skipped(text: string, ref: Date): { text: string; off: string[] } {
  const off: string[] = []
  const kept = text.replace(SKIP, (all, day: string, at: number) => new RegExp(`\\b${day}\\b`, 'i').test(text.slice(0, at)) ? (off.push(...daysIn(day, ref)), '') : all)
  return off.length ? { text: kept, off } : { text, off }
}

/** What he said as rows to check. Plans without an hour get a free one, around his calendar and each other. */
export function fromSpeech(plans: Said[], changed: string, items: Item[], names: Names, today: string, now: number, hours: { dayStart: number; dayEnd: number }, info: (day: string) => Pick<DayInfo, 'blocks' | 'open'>, text = ''): Row[] {
  const used = new Set<string>(), mine = new Map<string, Span[]>()
  const ref = new Date(`${today}T${fromMin(Math.min(now, 1439))}:00`), cut = skipped(text, ref)
  if (cut.off.length) { text = cut.text; plans = plans.map(s => ({ ...s, said: skipped(s.said, ref).text })) }
  const heard = share(once(plans.filter(s => s.title.trim()), changed), ref), spots = places(text, heard)
  const rows = heard.flatMap((s, n): (Row & { part: string })[] => {
    const item = known(s, items.filter(i => !used.has(i.id)))
    if (item) used.add(item.id)
    const { days: [day, ...also], time, due, repeat, notes, part, minutes } = when(s, spots[n].wide, spots[n].line, changed, text, ref, names, today)
    const found = findProject(s.said, names), area = AREAS.find(a => a === s.place)
    const place = found.area ? { area: found.area, project: found.project } : area ? { area, project: '' }
      : names.courses.includes(s.place) ? { area: 'Classes' as Area, project: s.place } : names.lifestyle?.includes(s.place) ? { area: 'Lifestyle' as Area, project: s.place } : { area: 'Projects' as Area, project: s.place }
    if (item) return [{ ...fromItem(item), fresh: { title: s.title.trim(), ...place, repeat, notes }, day: day || item.day, time: time || (day && day !== item.day ? '' : item.time), due: due || item.due, minutes: minutes ?? item.minutes ?? s.minutes, part }]
    const all = [...new Set([day, ...also])], days = all.filter(d => !cut.off.includes(d))
    return (days.length ? days : all).map(day => ({ title: s.title.trim(), ...place, day, time, minutes: minutes ?? s.minutes, due, repeat, notes, picked: false, part }))
  })
  const take = (r: Row) => { if (isDate(r.day) && r.time) mine.set(r.day, [...(mine.get(r.day) ?? []), { from: toMin(r.time), to: toMin(r.time) + (r.minutes ?? 30) }]) }
  rows.forEach(take)
  const free = (day: string, need: number, part: string, first: number, last: number) => {
    const busy = [...info(day).blocks.filter(b => b.kind !== 'hint' && (b.item ? b.item.status !== 'Done' : b.ev!.busy)), ...(mine.get(day) ?? [])]
    const room = (from: number, to: number) => {
      from = Math.max(from, first, hours.dayStart * 60, day === today ? Math.ceil(now / 15) * 15 : 0)
      for (const b of busy.sort((a, b) => a.from - b.from)) { if (from + need <= b.from) break; if (b.to > from) from = Math.ceil(b.to / 15) * 15 }
      return from + need <= Math.min(to, last, hours.dayEnd * 60) ? from : -1
    }
    if (FROM[part]) return room(FROM[part], TO[part])
    const liked = room(10 * 60, 24 * 60)
    return liked < 0 ? room(0, 24 * 60) : liked
  }
  return rows.map(({ part, ...r }) => {
    if (r.time) return r
    const need = r.minutes ?? 30, end = plus(today, AHEAD), last = r.due && r.due >= today && r.due < end ? r.due : end
    // only today and the next three days get a time from the planner
    if (isDate(r.day) && r.day > end) return { ...r, notes: r.notes || (FROM[part] ? `In the ${part}` : '') }
    const days = isDate(r.day) ? [r.day] : Array.from({ length: AHEAD + 1 }, (_, n) => plus(today, n)).filter(d => d <= last)
    const load = (d: string) => info(d).open - (mine.get(d) ?? []).reduce((n, b) => n + b.to - b.from, 0)
    const picked = !isDate(r.day)
    // one that repeats within days starts on the first day it can, and the rest go where the written ones go
    const often = ['Daily', 'Every 3 days', 'Weekdays'].includes(r.repeat), best = picked && !often ? soonest(today, r.due, load, need) : ''
    if (r.repeat === 'Weekdays' && picked) days.splice(0, 9, ...days.filter(d => ![0, 6].includes(at(d).getDay())))
    if (best) days.splice(0, 9, best, ...days.filter(d => d !== best))
    for (const day of days) { const from = free(day, need, part, after(r.notes), day === r.due ? dueAt(r.notes) : 24 * 60); if (from >= 0) { const x = { ...r, day, time: fromMin(from), picked: picked && !often, notes: r.notes.replace(/^In the (?:morning|afternoon|evening)\n?/, '') }; take(x); return x } }
    return r
  })
}
