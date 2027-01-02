import { iso, mondayOf, plus } from './dates'

// Speech and quick typing write numbers out: "at six thirty", "quarter to seven", "forty five minutes". Put in figures, the same rules read both.
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty']
const NTH = 'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second twenty-third twenty-fourth twenty-fifth twenty-sixth twenty-seventh twenty-eighth twenty-ninth thirtieth thirty-first'.split(' ')
const NUM = `(?:(?:${TENS.slice(2).join('|')})(?:[\\s-]+(?:${ONES.slice(1, 10).join('|')}))?|${ONES.slice(1).join('|')})`, HOUR = `(?:${ONES.slice(1, 13).join('|')})`, MIN = `(?:o[h']?[\\s-]+(?:${ONES.slice(1, 10).join('|')})|${NUM})`
const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' '), DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?'
/** What can follow an hour. "At five guys" and "by one of them" aren't hours. */
const NEXT = `(?=\\s*(?:$|[.,;:!?)–-]|(?:sharp|in|on|for|with|tomorrow|today|tonight|this|next|every|each|and|or|then|to|until|till|i|i'll|i’ll|we|because|so|but|at|by|due|from|after|before|if|when|instead|not|${DAY})\\b))`
const AMPM = `(?=\\s*(?:[ap]\\.?m\\b|o['’]?\\s?clock|in the (?:morning|afternoon|evening)|at night))`
const value = (w: string) => (/^\d/.test(w) ? +w : w.toLowerCase().replace(/^o[h']?[\s-]+/, '').split(/[\s-]+/).reduce((n, x) => n + (ONES.includes(x) ? ONES.indexOf(x) : TENS.indexOf(x) * 10), 0))
const at = (h: string, m?: string) => `${value(h)}${m ? `:${String(value(m)).padStart(2, '0')}` : ''}`
const re = (s: string) => new RegExp(s, 'gi'), dayIndex = (w: string) => DAYS.findIndex(d => d.startsWith(w.toLowerCase().slice(0, 3)))
const UNIT = '(?:minutes?|mins?|hours?|hrs?)'

/** A stretch of time, such as "two weeks" in "two weeks of notes". It isn't a date unless it says "in two weeks". */
export const LENGTH = re(`(?<!\\b(?:in|within|after)\\s+(?:about\\s+|around\\s+|like\\s+)?)\\b(?:\\d+(?:\\.\\d+)?|an?|a few|several|a couple(?: of)?|${NUM})[\\s-]*(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\\b(?!\\s+(?:from|later|after|before|ago)\\b)`)

const HOURS: [RegExp, (...m: string[]) => string][] = [
  [re(`\\b(${NUM}|\\d+)\\s+and\\s+a\\s+half\\s+(?:hours?|hrs?)\\b`), (_, n) => `${value(n) + .5} hours`],
  [re(`\\b(${NUM}|\\d+)\\s+hours?\\s+and\\s+a\\s+half\\b`), (_, n) => `${value(n) + .5} hours`],
  [re(`\\b(${NUM})[\\s-]+(?=${UNIT}\\b)`), (_, n) => `${value(n)} `],
  [/\ban?\s+hour\s+and\s+a\s+quarter\b/gi, () => '75 minutes'], [/\bthree[\s-]+quarters?\s+of\s+an\s+hour\b/gi, () => '45 minutes'], [/\b(?:a\s+)?quarter\s+(?:of\s+an\s+)?hour\b/gi, () => '15 minutes'],
  [/\ban\s+hour\s+and\s+(?=\d{1,2}\s*min)/gi, () => '1 hour and '], [/\ban\s+hour\s+or\s+two\b/gi, () => '2 hours'], [/\ba\s+couple\s+(?:of\s+)?hours\b/gi, () => '2 hours'], [/\b(?:a\s+few|several)\s+hours\b/gi, () => '3 hours'],
  [re(`\\b(?:\\d+(?:\\.\\d+)?|${NUM})\\s*(?:-|–|to|or)\\s*(\\d+(?:\\.\\d+)?\\s*${UNIT})\\b`), (_, n) => n], [re(`\\b(${UNIT})\\s+or\\s+so\\b`), (_, u) => u],
  [re(`\\b(?:a\\s+)?(quarter|half|five|ten|twenty(?:[\\s-]five)?)\\s+(?:minutes\\s+)?(?:past|after)\\s+(${HOUR}|1[0-2]|[1-9])\\b`), (_, m, h) => `${value(h)}:${/quarter/i.test(m) ? 15 : /half/i.test(m) ? 30 : String(value(m)).padStart(2, '0')}`],
  [re(`\\b(?:a\\s+)?quarter\\s+(?:to|of|till|before)\\s+(${HOUR}|1[0-2]|[1-9])\\b`), (_, h) => `${value(h) - 1 || 12}:45`],
  [re(`\\bat\\s+(five|ten|twenty(?:[\\s-]five)?)\\s+(?:minutes\\s+)?(?:to|till)\\s+(${HOUR})\\b`), (_, m, h) => `at ${value(h) - 1 || 12}:${60 - value(m)}`],
  [re(`\\b(from)\\s+(${HOUR}|\\d{1,2})(?:[\\s-]+(${MIN}))?\\s+(to|until|till)\\s+(${HOUR})(?:[\\s-]+(${MIN}))?\\b(?:${NEXT}|${AMPM})`), (_, a, h, m, b, i, n) => `${a} ${at(h, m)} ${b} ${at(i, n)}`],
  [re(`\\b(from)\\s+(${HOUR})(?:[\\s-]+(${MIN}))?\\s+(?=(?:to|until|till)\\s+\\d)`), (_, a, h, m) => `${a} ${at(h, m)} `],
  [re(`\\b(at|around|by|before|until|till|about)\\s+(${HOUR})(?:[\\s-]+(${MIN}))?\\b(?:${NEXT}|${AMPM})`), (_, a, h, m) => `${a} ${at(h, m)}`],
  [re(`\\b(${HOUR})(?:[\\s-]+(${MIN}))?\\b${AMPM}`), (_, h, m) => at(h, m)],
  [re(`(?<!\\b(?:multipl|divid|increas|reduc|scal|rais|lower|cut)\\w*\\b[^.;,]*)\\b(by|before|until|till)\\s+(1[0-2]|[1-9])\\b(?![:/.]\\d)${NEXT}`), (_, a, h) => `${a} ${h}:00`],
  [re(`\\b(${HOUR})[\\s-]+(fifteen|thirty|forty[\\s-]five)\\b${NEXT}`), (_, h, m) => at(h, m)],
]

/** The next time the month has that day, today included. Day 0 is the last one. */
function nextNth(n: number, today: string) {
  const [y, m] = today.split('-').map(Number)
  for (let k = 0; k < 13; k++) { const d = n ? new Date(y, m - 1 + k, n) : new Date(y, m + k, 0); if ((!n || d.getDate() === n) && iso(d) >= today) return iso(d) }
  return today
}
const nth = (w: string) => (/^last/i.test(w) ? 0 : /^\d/.test(w) ? parseInt(w) : NTH.indexOf(w.toLowerCase().replace(/\s+/, '-')))
const ORD = `(?:\\d{1,2}(?:st|nd|rd|th)|${[...NTH].slice(1).reverse().join('|').replace(/-/g, '[\\s-]')})`

/** Puts hours, lengths and days that were written out in the form the other rules read. */
export function figures(s: string, today: string): string {
  for (const [r, f] of HOURS) s = s.replace(r, f)
  const named = (w: string, more: number) => { const d = /^(?:today|now)$/i.test(w) ? today : /^tomorrow$/i.test(w) ? plus(today, 1) : plus(today, (dayIndex(w) - new Date(today + 'T12:00').getDay() + 7) % 7); return plus(d, more * 7) }
  s = s.replace(re(`\\b(a|one|two|three|four|[1-9])\\s+weeks?\\s+from\\s+(today|now|tomorrow|${DAY})\\b`), (_, n, w) => named(w, /^a$/i.test(n) ? 1 : value(n)))
  s = s.replace(re(`\\b(?:the\\s+)?(${DAY})\\s+after\\s+next\\b`), (_, w) => named(w, dayIndex(w) === new Date(today + 'T12:00').getDay() ? 2 : 1))
  s = s.replace(/\b(?:the\s+)?week\s+after\s+next\b/gi, () => plus(mondayOf(today), 14)).replace(/\b(?:sometime\s+|early\s+)?next\s+month\b/gi, () => { const [y, m] = today.split('-').map(Number); return iso(new Date(y, m, 1)) })
  // "the 15th of every month"
  s = s.replace(re(`\\b(?:on\\s+)?(?:the\\s+)?(${ORD}|last\\s+day)\\s+(?:day\\s+)?of\\s+(?:every|each)\\s+month\\b`), (_, w) => `every month on ${nextNth(nth(w), today)}`)
  s = s.replace(re(`\\b(?:every|each)\\s+month\\s+on\\s+the\\s+(${ORD}|last\\s+day)\\b`), (_, w) => `every month on ${nextNth(nth(w), today)}`)
  s = s.replace(re(`\\b(on|by|before|until|due)\\s+the\\s+(${[...NTH].slice(1).reverse().join('|').replace(/-/g, '[\\s-]')})\\b(?=\\s*(?:$|[.,;!?]|(?:at|in|for|i|with|of)\\b))`), (_, a, w) => { const n = nth(w); return `${a} the ${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}` })
  // "Monday through Friday" names every day in between
  if (/\b(?:every|each)\s+mon(?:day)?\s*(?:through|thru|to|-|–)\s*fri(?:day)?\b/i.test(s)) s = s.replace(/\b(?:every|each)\s+mon(?:day)?\s*(?:through|thru|to|-|–)\s*fri(?:day)?\b/gi, 'every weekday')
  return s.replace(re(`\\b(from\\s+)?(${DAY})\\s*(through|thru|to|-|–)\\s*(${DAY})\\b`), (all, from, a, to, b) => {
    if (/^to$/i.test(to) && (!from || /\b(?:move|moved|push|switch|change|reschedule|shift)\b/i.test(s))) return all
    const i = dayIndex(a), n = (dayIndex(b) - i + 7) % 7, list = Array.from({ length: n + 1 }, (_, k) => DAYS[(i + k) % 7])
    return n ? `${list.slice(0, -1).join(', ')} and ${list[n]}` : all
  })
}
