import * as chrono from 'chrono-node'
import { addDays } from 'date-fns'
import { at, clock, fromMin, gap, isDate, iso, mondayOf, plus, toMin } from './dates'
import { figures, LENGTH } from './figures'
import type { Area, Draft, Names, Repeat } from './types'

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?'
const DUE = /(?:\b(?:is |are |it's |it’s )?(?:due|deadline|needed)(?: (?:date|is|on|by|before|at))*|\bby|\bbefore|\buntil|\bno later than)(?:\s+(?:the|my|our))?[\s:]*$/i
const LATE = /\b(?:dinner|supper|tonight|evening|(?:week)?nights?|party|concert|movies?|drinks)\b/i, EARLY = /\b(?:breakfast|wake|waking|sunrise|morning)\b/i
const LEAD = /(?:\b(?:on|at|for|from|starting|start|in|sometime|the|around|this|coming)\s*|[,;:\-–(]\s*)$/i

const nextDay = (ref: Date, i: number) => { for (let n = 0; n < 7; n++) { const d = addDays(ref, n); if (d.getDay() === i) return iso(d) } return iso(ref) }
const dayIndex = (w: string) => DAYS.findIndex(d => d.startsWith(w.toLowerCase().slice(0, 3)))

function duration(s: string): [string, number | null] {
  const m = /(?<!\bin )(?<!\bin about )(?:\b(?:for|about|takes?|around|like)\s+|~\s*)*(?:\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)(?:\s*(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?|m)?)?\b|\b(\d{1,3})\s*(?:-\s*)?(?:minutes?|mins?)\b|\b(\d{2})m\b|\b(half an hour|half hour|an hour and a half|an hour|one hour|two hours|three hours)\b)/i.exec(s)
  if (!m) return [s, null]
  const words: Record<string, number> = { 'half an hour': 30, 'half hour': 30, 'an hour and a half': 90, 'an hour': 60, 'one hour': 60, 'two hours': 120, 'three hours': 180 }
  const n = m[5] ? words[m[5].toLowerCase()] : m[3] || m[4] ? +(m[3] ?? m[4]) : +m[1] * 60 + +(m[2] ?? 0)
  return n >= 5 && n <= 1440 ? [s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length), Math.round(n)] : [s, null]
}

/** "3/8 bolts", "1/4-20 screws" and "half of the 2/3 left" are sizes and shares, not the eighth of March. */
const isSize = (found: string, before: string, after: string) => {
  const part = /^(\d{1,2})\/(\d{1,2})(-\d+)?$/.exec(found.trim())
  if (!part) return false
  if (/^\s*(?:of|full|done|left|through)\b/i.test(after)) return true
  return +part[1] < +part[2] && /^(?:2|4|8|16|32|64)$/.test(part[2]) && (!!part[3] || /^(?:\s*["”″]|-\d|\s*[x×]\s*\d|\s*in\.|[\s-]*(?:inch(?:es)?|mm|drill|bits?|bolts?|screws?|nuts?|washers?|rods?|tub(?:e|es|ing)|pipes?|dowels?|hoses?|sockets?|wrench(?:es)?|plywood|ply|holes?|npt|taps?|magnets?|acrylic|aluminum|steel|cups?|tsp|tbsp|teaspoons?|tablespoons?|miles?|scale)\b)/i.test(after) || /(?:^|\s)\d+[\s-]$|[x×]\s*$/i.test(before))
}
function tidy(s: string, names: Names) {
  let t = s.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ')
  for (let i = 0; i < 4; i++) t = t.trim().replace(/^(?:and|then|also|plus|to|i (?:also )?(?:need|have|want|gotta|got) to|i should|need to|have to|gotta|remember to|don't forget to|on|at|[-–•*,.;:])(?=\s|$)\s*/i, '').replace(/\s*(?:\b(?:on|at|by|due|for|and|the|then|is|sometime|every|before|starting)|[-–,.;:])$/i, '')
  for (const c of names.courses) { const [a, n] = c.split(' '); t = t.replace(new RegExp(`\\b${a}\\s*${n}\\b`, 'i'), c) }
  for (const n of names.students) t = t.replace(new RegExp(`\\b${n}\\b`, 'gi'), n)
  t = t.replace(/\bi\b/g, 'I').trim()
  return t && t[0].toUpperCase() + t.slice(1)
}

export function findProject(s: string, names: Names): { project: string; area?: Area } {
  for (const c of names.courses) {
    const [a, n] = c.split(' '), short = a === 'COMPSCI' ? '(?:compsci|comp sci|cs)' : a
    if (new RegExp(`\\b${short}\\s*${n}\\b`, 'i').test(s)) return { project: c, area: 'Classes' }
  }
  if (names.students.some(n => new RegExp(`\\b${n}(?:'?s|’s)?\\b`, 'i').test(s))) return { project: '', area: 'Tutoring' }
  const hit = [...names.projects].sort((a, b) => b.length - a.length).find(p => new RegExp(`\\b${p.replace(/[^\w\s]/g, '\\$&')}\\b`, 'i').test(s))
  if (hit) return { project: hit, area: 'Projects' }
  const life = names.lifestyle?.find(n => new RegExp(`\\b${n.replace(/[^\w\s]/g, '\\$&')}\\b`, 'i').test(s)) ?? (GYM.test(s) ? names.lifestyle?.find(n => n === 'Gym') : undefined)
  return life ? { project: life, area: 'Lifestyle' } : { project: '' }
}
const GYM = /\b(gym|work\s?outs?|lifting|cardio|leg day|(?:upper|lower)[ -]body)\b/i

/** Plans written on a class or project tab go there, unless their words name another place. */
export function land(d: Draft, words: string, names: Names, to?: { area: Area; project: string }): Draft {
  if (!to || d.project) return d
  return (findProject(words, names).area ?? certainArea(words) ?? to.area) === to.area ? { ...d, area: to.area, project: to.project } : d
}

/** Words that settle the area on their own, whatever the model says. */
function certainArea(s: string): Area | undefined {
  if (/\b(tutor(?:ing)?|isee)\b/i.test(s)) return 'Tutoring'
  if (/\b(internships?|resume|résumé|cover letter|recruiter|linkedin)\b/i.test(s)) return 'Internships'
  if (/\b(homework|hw|problem set|pset|midterm|recitation|lab report)\b/i.test(s)) return 'Classes'
  if (GYM.test(s)) return 'Lifestyle'
}

export function guessArea(s: string): Area {
  if (/\b(tutor\w*|isee|lesson)\b/i.test(s)) return 'Tutoring'
  if (/\b(intern\w*|resume|résumé|cover letter|recruiter|interview|applications?|apply|career|linkedin)\b/i.test(s)) return 'Internships'
  if (/\b(homework|hw|problem set|pset|exam|midterm|final|quiz|essay|lecture|professor|lab report|study|textbook|recitation|class|register)\b/i.test(s)) return 'Classes'
  if (/\b(code|app|website|firmware|cad|prototype|github|deploy|bug|demo)\b/i.test(s)) return 'Projects'
  if (GYM.test(s) || /\b(yoga|tennis|jog|swim|meal prep)\b/i.test(s)) return 'Lifestyle'
  return 'Personal'
}

/** Turns one plan's words into dates, times and a clean name. The words themselves are never made up. */
export const resolve = (words: string, ref: Date, names: Names, hint: Hint = {}): Draft[] => read(words, ref, names, hint).map(({ named: _, ...d }) => d)
interface Hint { area?: string; minutes?: number; on?: string }

/** "Study for the quiz on Monday" says when the quiz is, so it's a deadline. */
const TEST = /\b(?:study|studying|prep|prepare|preparing|cram|cramming|review|reviewing|practice|get ready)\s+for\b[^.;]*\b(?:quiz(?:zes)?|exams?|tests?|midterms?|finals?|interviews?)\s*$/i
const PART = /\b(?:(morning)|(afternoon)|(evening|tonight|night))\b/i
/** "Before my 10 a.m. meeting tomorrow": the meeting, and its day when it comes right after. */
const EVENT = /^\s+((?!(?:i|i'm|i’m|we|and|then|to|so|because|or|but|at|on|in|for|with|tomorrow|today|tonight|next|this)\b)[a-z][\w'’-]*(?:\s+(?!(?:i|i'm|i’m|we|and|then|to|so|because|or|but|at|on|in|for|with|next|this)\b)[a-z0-9][\w'’-]*){0,2}?)\s*(?=$|[,.;]|\s(?:i|i'm|i’m|we|and|then|to|so|because|or|but|at|on|in|for|with|next|this)\b)/i

/** The day he means. "Saturday until 5" comes back as the Saturday that's over. */
function ahead(start: { isCertain(c: 'day' | 'weekday'): boolean; date(): Date }, today: string): Date {
  const d = start.date()
  while (!start.isCertain('day') && start.isCertain('weekday') && iso(d) < today) d.setDate(d.getDate() + 7)
  return d
}
/** The meeting after an hour: what it's called, its day, where the words about it stop, and whether he said it before what he has to do ("before my 10 a.m. meeting I need to …"). */
function meeting(s: string, r: { index: number; text: string }, then?: { index: number; text: string; start: { isCertain(c: 'hour' | 'day' | 'weekday'): boolean; date(): Date } }) {
  const from = r.index + r.text.length, what = EVENT.exec(s.slice(from, then?.index))
  if (!what) return null
  const stop = from + what[0].length, on = then && !then.start.isCertain('hour') && (then.start.isCertain('day') || then.start.isCertain('weekday')) && /^\s*(?:on\s+)?$/.test(s.slice(stop, then.index)) ? then : null
  const end = on ? on.index + on.text.length : stop
  return { name: what[1], on: on && iso(on.start.date()), end, first: (s: string, before: string) => /\w/.test(s.slice(end)) && !before.replace(/\b(?:after|before|by)\s+(?:the|my|our)\s*$/i, '').trim() }
}
/** "The 10th" means the next 10th. */
const nextDate = (s: string, ref: Date) => s.replace(/\b(?:the\s+)(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of|grade|floor|street|chapter|problem))/gi, (all, n) => {
  for (let m = 0; m < 13; m++) { const d = new Date(ref.getFullYear(), ref.getMonth() + m, +n); if (d.getDate() === +n && iso(d) >= iso(ref)) return iso(d) }
  return all
})

/** The same, and whether he named a day himself. One that only comes with an hour ("at 6") isn't named. */
export function read(words: string, ref: Date, names: Names, hint: Hint = {}): (Draft & { named: boolean })[] {
  words = figures(words, iso(ref))
  let named = false, s = ` ${words} `, repeat: Repeat = '', day = '', time = '', due = '', notes = '', weekly: number[] = []
  const today = iso(ref)
  let minutes: number | null
  ;[s, minutes] = duration(s)
  const cut = (r: RegExp) => { const m = r.exec(s); if (m) s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); return m }

  const list = `${DAY}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*|\\s*/\\s*)${DAY})*`
  const each = cut(new RegExp(`\\b(?:on\\s+)?(?:every|each)\\s+(${list})\\b`, 'i')) ?? cut(new RegExp(`\\bon\\s+((?:${DAYS.join('s|')}s)(?:(?:\\s*,\\s*|\\s+and\\s+)(?:${DAYS.join('s|')}s))*)\\b`, 'i'))
  if (!each) {
    // "Sat and Sun" is one for each day, or the second day would be lost
    const both = new RegExp(`\\b${DAY}(?:\\s*,\\s*${DAY})*\\s*,?\\s*(?:and|&)\\s*${DAY}\\b`, 'i').exec(words), days = both?.[0].match(new RegExp(`\\b${DAY}\\b`, 'gi')) ?? []
    if (new Set(days.map(dayIndex)).size > 1) return [...new Set(days.map(dayIndex))].flatMap(n => read(words.replace(both![0], DAYS[n]), ref, names, hint))
  }
  if (each) { repeat = 'Weekly'; weekly = [...new Set(each[1].match(new RegExp(DAY, 'gi'))!.map(dayIndex))] }
  else if (/\b(?:every|each)\s+week(?:day|night)\b|\b(?:on\s+)?week(?:days|nights)\b/i.test(s)) {
    const m = cut(/\b(?:(?:every|each)\s+week(day|night)|(?:on\s+)?week(day|night)s)(?:\s+(morning|afternoon|evening)s?)?\b/i)!
    repeat = 'Weekdays'
    if (m[3] || (m[1] ?? m[2]).toLowerCase() === 'night') notes = `In the ${m[3]?.toLowerCase() ?? 'evening'}`
  }
  else if (cut(/\bevery\s+(?:3|three)\s+days\b|\bevery\s+(?:third|3rd)\s+day\b/i)) repeat = 'Every 3 days'
  else if (cut(/\b(?:every\s?day|each day|daily)\b/i)) repeat = 'Daily'
  else if (cut(/\b(?:every|each) week\b|\bweekly\b/i)) repeat = 'Weekly'
  else if (cut(/\b(?:every|each) month\b|\bmonthly\b/i)) repeat = 'Monthly'
  else { const m = /\b(?:every|each) (morning|evening|night|afternoon)\b/i.exec(s); if (m) { repeat = 'Daily'; s = s.replace(m[0], ' '); notes = `In the ${m[1].toLowerCase().replace('night', 'evening')}` } }

  const meal = cut(/\bafter\s+(breakfast|lunch|dinner)\b/i)
  if (meal) notes = `After ${meal[1].toLowerCase()}`
  if (cut(/\b(?:by |before )(?:the )?end of (?:the |this )?week\b/i)) due = plus(mondayOf(today), 6)
  if (cut(/\b(?:some\s?time |later |any\s?time )?this week\b(?!end)/i)) day = 'This week', named = true
  else if (cut(/\b(?:some\s?time |early )?next week\b(?!end)/i)) day = plus(mondayOf(today), 7), named = true

  s = nextDate(s, ref)

  const found = chrono.casual.parse(s.replace(LENGTH, m => '·'.repeat(m.length)), ref, { forwardDate: true }).filter(r => !/^(?:may|now|march|sun|mar|second|\d+(?:\.\d+)?(?:\s*-\s*\d+)?)$/i.test(r.text.trim()) && !isSize(r.text, s.slice(0, r.index), s.slice(r.index + r.text.length)))
  let kept = '', end = 0, skip = false
  for (const [i, r] of found.entries()) {
    if (skip) { skip = false; continue }
    let before = s.slice(end, r.index)
    const d = ahead(r.start, today), isDay = r.start.isCertain('day') || r.start.isCertain('weekday') || /\b(?:today|tomorrow|tonight|morning|weekend|evening|afternoon|in \d+|in an?)\b/i.test(r.text)
    let t = ''
    if (r.start.isCertain('hour')) {
      let h = r.start.get('hour')!
      if (!r.start.isCertain('meridiem') && !/\b0\d:/.test(r.text)) h = evening(h, words)
      t = fromMin(h * 60 + (r.start.get('minute') ?? 0))
      if (r.end?.isCertain('hour') && minutes === null) { const e = r.end.date(), wall = (e.getHours() - d.getHours()) * 60 + e.getMinutes() - d.getMinutes(), n = /\bmidnight\b/i.test(r.text) ? (wall + 1440) % 1440 : gap(iso(r.start.date()), iso(e)) * 1440 + wall; if (n >= 5 && n <= 720) minutes = n }
    }
    const test = isDay && TEST.test(before)
    const first = !!t && /\bbefore\s+(?:(?:the|my|our)\s+)?(?!(?:i|we|you|it|going|leaving|then)\b)[a-z][\w'’-]*(?:\s+[a-z0-9][\w'’-]*){0,2}\s*$/i.test(before)
    // "after my 2 o'clock class on Monday" says what has to be over first
    const over = !isDay && !!t && /\bafter\s+(?:the|my|our)\s*$/i.exec(before), past = over && meeting(s, r, found[i + 1])
    if (past) {
      if (past.on) { day = past.on; named = skip = true }
      end = past.end
      kept += past.first(s, kept + before) ? `${before.slice(0, over.index)} ` : `${before} ${past.name} `
      notes = `After ${clock(t)}`
      continue
    }
    if (DUE.test(before) || test || first) {
      if (/^11:[345]/.test(t) && !r.start.isCertain('meridiem')) t = `23${t.slice(2)}` // "due at 11:59" is the end of that day
      const strict = /\bbefore(?:\s+(?:the|my|our))?[\s:]*$/i.test(before) && !t
      before = before.replace(DUE, ' ')
      // midnight is the end of a day, so the day before is the last one to do it
      // ("Sunday at midnight" is the end of Sunday, "Sunday 12 AM" the end of Saturday)
      const midnight = t === '00:00' || /\bmidnight\b/i.test(r.text), last = midnight && t === '00:00' && iso(d) > today && !(isDay && /\bmid|\btonight\b/i.test(r.text)) ? plus(iso(d), -1) : iso(d)
      due = strict && isDay && iso(d) > today ? plus(iso(d), -1) : isDay ? last : due || (isDate(day) ? day : last)
      const my = !isDay && /\b(by|before)\s+(the|my|our)\s*$/i.exec(s.slice(end, r.index)), what = my && meeting(s, r, found[i + 1])
      if (what) {
        if (what.on) { due = what.on; skip = true }
        end = what.end
        kept += what.first(s, kept + before) ? ' ' : `${before} ${my[0]} ${what.name} `
        notes = `Due at ${midnight ? 'midnight' : clock(t)}`
        continue
      }
      if (t) notes = `Due at ${midnight ? 'midnight' : clock(t)}`
    } else {
      while (LEAD.test(before)) before = before.replace(LEAD, '')
      if (isDay && !each) { day = iso(d); named = true }
      const part = !t && PART.exec(r.text)
      if (part) notes = `In the ${part[1] ? 'morning' : part[2] ? 'afternoon' : 'evening'}`
      if (t) { time = t; if (!day && !each) day = isDate(hint.on ?? '') ? hint.on! : t > fromMin(ref.getHours() * 60 + ref.getMinutes()) ? today : plus(today, 1) }
    }
    kept += before + ' '
    end = r.index + r.text.length
  }
  kept += s.slice(end)

  const { project, area } = findProject(words, names)
  const title = tidy(kept, names) || tidy(words, names)
  const guess = guessArea(words)
  const draft = {
    named: named || weekly.length > 0, title, project, day, time, minutes: minutes ?? (hint.minutes && hint.minutes >= 5 ? Math.min(480, Math.round(hint.minutes / 5) * 5) : null), due, repeat, notes, picked: false,
    area: area ?? certainArea(words) ?? (hint.area && hint.area !== 'Personal' ? (hint.area as Area) : guess),
  }
  if (repeat && !weekly.length && !draft.day) draft.day = isDate(hint.on ?? '') ? hint.on! : today
  // a repeating one starts on a day it happens, and at a time that's still ahead
  if (repeat === 'Weekdays') while ([0, 6].includes(at(draft.day).getDay())) draft.day = plus(draft.day, 1)
  const gone = (d: string) => d === today && !!time && time <= fromMin(ref.getHours() * 60 + ref.getMinutes())
  return weekly.length ? weekly.map(w => nextDay(ref, w)).map(d => ({ ...draft, day: gone(d) ? plus(d, 7) : d })) : [draft]
}

/** Names something to do and says when, unlike a bare "7pm" or "Tuesday". */
const dated = (p: string) => { const r = chrono.parse(p).filter(r => !isSize(r.text, p.slice(0, r.index), p.slice(r.index + r.text.length))); return r.length > 0 && /[a-z]{3}/i.test(r.reduce((t, x) => t.replace(x.text, ' '), p).replace(/\b(?:and|the|then|also|with|for|due|by|from|until)\b/gi, ' ')) }

/** A quick split used while the model is still thinking, and if it isn't available. */
export function splitRough(text: string) {
  const lines = text.split(/\n|;|(?<=[a-z\d)])\.\s+(?=\S)/i)
  const verb = /^(?:and |then |also )?(?:call|text|email|buy|get|go|gym|pick|finish|start|do|make|apply|study|read|write|prep\w*|clean|pay|book|schedule|send|submit|review|meet|tutor|work|practice|run|fix|build|plan|return|drop|laundry|dinner|lunch|breakfast|math|engr|compsci|cs|\w+ (?:homework|hw|problem|lab|essay|exam|quiz|test))\b/i
  return lines.flatMap(l => {
    const out: string[] = []
    for (const p of l.split(/,\s*|\s+and\s+(?=\S)/)) {
      if (out.length && !verb.test(p.trim()) && !(dated(out[out.length - 1]) && dated(p))) out[out.length - 1] += (/,/.test(l) ? ', ' : ' and ') + p
      else out.push(p)
    }
    return out
  }).map(p => p.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim()).filter(p => /\w/.test(p))
}

const tokens = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g)?.filter(w => !/^(?:and|the|to|a|an|my|i|on|at|for|by|of|then|also)$/.test(w)) ?? []
const overlap = (a: string, b: string) => { const x = tokens(a), y = new Set(tokens(b)); return x.length ? x.filter(w => y.has(w)).length / x.length : 1 }

/** Checks the model's answer against what was typed: drops anything it made up and puts back anything it missed. */
export function checkModel(text: string, items: { words: string; area: string; minutes: number }[]) {
  const real = items.filter(i => i.words.trim() && overlap(i.words, text) >= 0.6).filter((i, n, all) => all.findIndex(o => o.words === i.words) === n)
  const said = real.map(i => i.words).join(' ')
  const missed = splitRough(text).filter(p => overlap(p, said) < 0.5).map(p => ({ words: p, area: '', minutes: 0 }))
  return [...real, ...missed]
}

/** Plans typed straight into a day or an area. They land there unless the words name another day. */
export function quickAdd(text: string, ref: Date, names: Names, to: { day?: string; area?: Area }): Draft[] {
  return splitRough(text).flatMap(w => resolve(w, ref, names, { on: to.day }).map(d => ({
    ...d, day: d.day || to.day || '', ...(to.area ? { area: to.area, project: d.area === to.area ? d.project : '' } : {}),
  })))
}

/** The day names in some words, in order. */
export const daysIn = (words: string, ref: Date) => chrono.casual.parse(nextDate(figures(words, iso(ref)), ref).replace(LENGTH, m => '·'.repeat(m.length)), ref, { forwardDate: true }).filter(r => r.start.isCertain('day') || r.start.isCertain('weekday')).map(r => iso(ahead(r.start, iso(ref))))
/** "At 6" is the evening, not dawn, and so is dinner at 7. */
export const evening = (h: number, words: string) => (h >= 1 && h < 12 && !EARLY.test(words) && (h <= 6 || LATE.test(words)) ? h + 12 : h)
