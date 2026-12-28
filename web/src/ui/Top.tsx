import { format } from 'date-fns'
import { at, plus, sundayOf } from '../lib/dates'
import { usePlanner, type View } from '../store'
import { Step } from './Bits'
import { SettingsMenu } from './Settings'

const PAGES: [View, string][] = [['week', 'Week'], ['assignments', 'School Assignments'], ['software', 'Software Projects'], ['engineering', 'Engineering Projects'], ['other', 'Other'], ['write', 'Write plans']]

/** The month or months a week touches, such as "December 2026" or "Dec 2026 to Jan 2027". */
function monthName(start: string) {
  const a = at(start), b = at(plus(start, 6))
  if (a.getMonth() === b.getMonth()) return format(a, 'MMMM yyyy')
  return `${format(a, a.getFullYear() === b.getFullYear() ? 'MMM' : 'MMM yyyy')} to ${format(b, 'MMM yyyy')}`
}

export function Top() {
  const p = usePlanner(), writing = p.view === 'write'
  return (
    <header className="top">
      <nav aria-label="Pages">{PAGES.map(([v, name]) => <button key={v} className="tab" aria-current={p.view === v ? 'page' : undefined} onClick={() => p.go(v)}>{name}</button>)}</nav>
      <div className="end">
        {!writing && p.mode === 'calendar' && <><h1>{monthName(sundayOf(p.day))}</h1><Step back={() => p.setDay(plus(p.day, -7))} next={() => p.setDay(plus(p.day, 7))} now="This week" onNow={() => p.setDay(p.today)} names={['Week before', 'Week after']} /></>}
        {!writing && p.view !== 'week' && <div className="seg" role="group" aria-label="Show as">{(['board', 'calendar'] as const).map(m => <button key={m} aria-pressed={p.mode === m} onClick={() => p.setMode(p.view, m)}>{m === 'board' ? 'Board' : 'Calendar'}</button>)}</div>}
        <SettingsMenu />
      </div>
    </header>
  )
}
