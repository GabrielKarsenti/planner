import { PenLine } from 'lucide-react'
import { usePlanner, type View } from '../store'
import { ColorsMenu } from './Colors'
import { SettingsMenu } from './Settings'
import { Voice } from './Voice'

export const PAGES: [View, string][] = [['week', 'Week'], ['assignments', 'School'], ['software', 'Software Projects'], ['engineering', 'Engineering Projects'], ['professional', 'Professional'], ['tutoring', 'Tutoring'], ['new', 'New Projects'], ['lifestyle', 'Lifestyle'], ['other', 'Other']]

export function Top() {
  const p = usePlanner()
  return (
    <header className="top">
      <nav aria-label="Pages">{PAGES.filter(([v]) => v === p.view || p.state.settings.pages?.[v] !== false).map(([v, name]) => <button key={v} className="tab" aria-current={p.view === v ? 'page' : undefined} onClick={() => p.go(v)}>{name}</button>)}</nav>
      <div className="end">
        {p.view !== 'week' && <div className="seg" role="group" aria-label="Show as">{(['board', 'calendar'] as const).map(m => <button key={m} aria-pressed={p.mode === m} onClick={() => p.setMode(p.view, m)}>{m === 'board' ? 'Board' : 'Calendar'}</button>)}</div>}
        <button className="btn plain write-open" onClick={() => p.setWriting(true)}><PenLine size={14} />Write plans</button>
        {p.state.has?.voice !== false && <Voice />}
        <ColorsMenu />
        <SettingsMenu />
      </div>
    </header>
  )
}
