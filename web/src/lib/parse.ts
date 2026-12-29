import * as chrono from 'chrono-node'
import { addDays } from 'date-fns'
import { clock, fromMin, isDate, iso, mondayOf, plus } from './dates'
import type { Area, Draft, Names, Repeat } from './types'

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?'
const DUE = /(?:\b(?:is |are |it's )?(?:due|deadline|needed)(?: (?:date|is|on|by|before))*|\bby|\bbefore|\buntil|\bno later than)[\s:]*$/i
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
export function resolve(words: string, ref: Date, names: Names, hint: { area?: string; minutes?: number; on?: string } = {}): Draft[] {
  let s = ` ${words} `, repeat: Repeat = '', day = '', time = '', due = '', notes = '', weekly: number[] = []
  const today = iso(ref)
  let minutes: number | null
  ;[s, minutes] = duration(s)
  const cut = (r: RegExp) => { const m = r.exec(s); if (m) s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); return m }

  const list = `${DAY}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*|\\s*/\\s*)${DAY})*`
  const each = cut(new RegExp(`\\b(?:on\\s+)?(?:every|each)\\s+(${list})\\b`, 'i')) ?? cut(new RegExp(`\\bon\\s+((?:${DAYS.join('s|')}s)(?:(?:\\s*,\\s*|\\s+and\\s+)(?:${DAYS.join('s|')}s))*)\\b`, 'i'))
  if (each) { repeat = 'Weekly'; weekly = [...new Set(each[1].match(new RegExp(DAY, 'gi'))!.map(dayIndex))] }
  else if (cut(/\b(?:every|each)\s+weekday\b|\bon weekdays\b/i)) repeat = 'Weekdays'
  else if (cut(/\bevery\s+(?:3|three)\s+days\b|\bevery\s+(?:third|3rd)\s+day\b/i)) repeat = 'Every 3 days'
  else if (cut(/\b(?:every\s?day|each day|daily)\b/i)) repeat = 'Daily'
  else if (cut(/\b(?:every|each) week\b|\bweekly\b/i)) repeat = 'Weekly'
  else if (cut(/\b(?:every|each) month\b|\bmonthly\b/i)) repeat = 'Monthly'
  else { const m = /\b(?:every|each) (morning|evening|night|afternoon)\b/i.exec(s); if (m) { repeat = 'Daily'; s = s.replace(m[0], ' ') } }

  if (cut(/\b(?:by |before )(?:the )?end of (?:the |this )?week\b/i)) due = plus(mondayOf(today), 6)
  if (cut(/\b(?:some\s?time |later |any\s?time )?this week\b(?!end)/i)) day = 'This week'
  else if (cut(/\b(?:some\s?time |early )?next week\b(?!end)/i)) day = plus(mondayOf(today), 7)

  // "the 10th" means the next 10th
  s = s.replace(/\b(?:the\s+)(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of|grade|floor|street|chapter|problem))/gi, (all, n) => {
    for (let m = 0; m < 13; m++) { const d = new Date(ref.getFullYear(), ref.getMonth() + m, +n); if (d.getDate() === +n && iso(d) >= today) return iso(d) }
    return all
  })

  const found = chrono.casual.parse(s, ref, { forwardDate: true }).filter(r => !/^(?:may|now|march|sun|mar|second|\d+(?:\.\d+)?(?:\s*-\s*\d+)?)$/i.test(r.text.trim()))
  let kept = '', end = 0
  for (const r of found) {
    let before = s.slice(end, r.index)
    const d = r.start.date(), isDay = r.start.isCertain('day') || r.start.isCertain('weekday') || /\b(?:today|tomorrow|tonight|morning|weekend|evening|afternoon|in \d+|in an?)\b/i.test(r.text)
    let t = ''
    if (r.start.isCertain('hour')) {
      let h = r.start.get('hour')!
      if (!r.start.isCertain('meridiem') && h >= 1 && h <= 6 && !/\b0\d:/.test(r.text)) h += 12 // "at 6" is the evening, not dawn
      t = fromMin(h * 60 + (r.start.get('minute') ?? 0))
      if (r.end?.isCertain('hour') && minutes === null) { const n = (r.end.date().getTime() - d.getTime()) / 60000; if (n >= 5 && n <= 720) minutes = n }
    }
    if (DUE.test(before)) {
      const strict = /\bbefore[\s:]*$/i.test(before) && !t
      before = before.replace(DUE, ' ')
      if (isDay || !day) due = strict && iso(d) > today ? plus(iso(d), -1) : iso(d)
      if (t) notes = `Due at ${clock(t)}`
    } else {
      while (LEAD.test(before)) before = before.replace(LEAD, '')
      if (isDay && !each) day = iso(d)
      if (t) { time = t; if (!day && !each) day = isDate(hint.on ?? '') ? hint.on! : t > fromMin(ref.getHours() * 60 + ref.getMinutes()) ? today : plus(today, 1) }
    }
    kept += before + ' '
    end = r.index + r.text.length
  }
  kept += s.slice(end)

  const { project, area } = findProject(words, names)
  const title = tidy(kept, names) || tidy(words, names)
  const guess = guessArea(words)
  const draft: Draft = {
    title, project, day, time, minutes: minutes ?? (hint.minutes && hint.minutes >= 5 ? Math.min(480, Math.round(hint.minutes / 5) * 5) : null), due, repeat, notes, picked: false,
    area: area ?? certainArea(words) ?? (hint.area && hint.area !== 'Personal' ? (hint.area as Area) : guess),
  }
  if (repeat && !weekly.length && !draft.day) draft.day = isDate(hint.on ?? '') ? hint.on! : today
  return weekly.length ? weekly.map(w => ({ ...draft, day: nextDay(ref, w) })) : [draft]
}

/** Names something to do and says when, unlike a bare "7pm" or "Tuesday". */
const dated = (p: string) => { const r = chrono.parse(p); return r.length > 0 && /[a-z]{3}/i.test(r.reduce((t, x) => t.replace(x.text, ' '), p).replace(/\b(?:and|the|then|also|with|for|due|by|from|until)\b/gi, ' ')) }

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
