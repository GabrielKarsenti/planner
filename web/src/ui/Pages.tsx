import { ChevronRight, Search } from 'lucide-react'
import { useState } from 'react'
import type { Area, Item, Tab } from '../lib/types'
import { GROUP, usePlanner, type View } from '../store'
import { Board } from './Board'
import { WeekCalendar } from './Calendar'
import { SchoolSync } from './School'
import { Assignments, Everything, ProjectTasks } from './Tasks'

/** The main page: everything open on the left, the week on the right. */
export function WeekPage() {
  return <div className="desk"><Everything /><WeekCalendar /></div>
}

const PAGES = {
  assignments: { all: 'All classes', find: 'Find an assignment', area: 'Classes' },
  software: { all: 'All software', find: 'Find a card', area: 'Projects' },
  engineering: { all: 'All engineering', find: 'Find a card', area: 'Projects' },
  professional: { all: 'All professional', find: 'Find a card', area: undefined },
  tutoring: { all: 'All tutoring', find: 'Find a card', area: 'Tutoring' },
  new: { all: 'All new projects', find: 'Find a card', area: 'Projects' },
  lifestyle: { all: 'All lifestyle', find: 'Find a card', area: 'Lifestyle' },
  other: { all: 'All other', find: 'Find a card', area: undefined },
} satisfies Record<Exclude<View, 'week'>, { all: string; find: string; area?: Area }>

/** A page of boards: one for each class, project or other section. */
export function BoardsPage() {
  const p = usePlanner(), view = p.view as Exclude<View, 'week'>, page = PAGES[view], group = GROUP[view], school = group === 'school', [find, setFind] = useState(''), words = find.trim().toLowerCase()
  const { courses } = p.state.names, classes = [...new Set([...courses, ...p.items.filter(i => i.area === 'Classes' && i.project !== 'School').map(i => i.project).filter(Boolean)])].sort()
  const tabs: Tab[] = school ? classes.map(c => ({ name: c, group: 'school', area: 'Classes', project: c })) : p.state.tabs.filter(t => t.group === group), names = new Set(tabs.map(t => t.name))
  const home = (i: Item) => (school ? i.project : i.tab)
  const items = p.items.filter(i => (school ? i.area === 'Classes' : names.has(i.tab)))
  const past = school ? p.state.names.past ?? [] : [], alone = !school && tabs.length < 2, [folded, setFolded] = useState(() => localStorage['fold Past classes'] !== 'open')
  const tab = alone ? tabs[0] : words ? undefined : tabs.find(t => t.name === p.tab)
  const shown = words ? items.filter(i => `${i.title} ${i.project} ${i.tab} ${i.next}`.toLowerCase().includes(words)) : tab ? items.filter(i => home(i) === tab.name) : items
  const pick = (n: string) => { p.setTab(p.view, n); setFind('') }
  const open = (n?: string) => items.filter(i => i.status !== 'Done' && (n === undefined || home(i) === n)).length
  const button = (t: Tab) => <button key={t.name} aria-current={t === tab || undefined} onClick={() => pick(t.name)}><i className="swatch" data-p={t.name} /><span title={t.name}>{t.name}</span>{open(t.name) > 0 && <small>{open(t.name)}</small>}</button>
  const over = tabs.filter(t => past.includes(t.name)), shut = folded && !over.some(t => t === tab)
  return <>
    {school && <div className="strip"><SchoolSync /></div>}
    <div className="with-tabs">
      {!alone && <nav className="tabs" aria-label={school ? 'Classes' : 'Projects'}>
        <label className="search"><Search size={14} /><input type="search" placeholder="Find" aria-label={page.find} value={find} onChange={e => setFind(e.target.value)} /></label>
        <button aria-current={(!words && !tab) || undefined} onClick={() => pick('')}><span>{page.all}</span>{open() > 0 && <small>{open()}</small>}</button>
        {tabs.filter(t => !past.includes(t.name)).map(button)}
        {over.length > 0 && <><button className="past" aria-expanded={!shut} onClick={() => { if (!folded && over.includes(tab!)) pick(''); localStorage['fold Past classes'] = shut ? 'open' : 'shut'; setFolded(!shut) }}><ChevronRight size={14} /><span>Past classes</span></button>{!shut && <div className="inside">{over.map(button)}</div>}</>}
      </nav>}
      {p.mode === 'board'
        ? <Board key={tab?.name ?? ''} items={shown} tab={tab} area={school ? 'Classes' : undefined} label={i => (tab ? ([tab.name, tab.project, tab.area].includes(i.project) ? '' : i.project) : home(i))} />
        : <div className="desk">{school ? <Assignments items={shown} project={tab?.name ?? ''} /> : <ProjectTasks items={shown} tab={tab} area={page.area} />}<WeekCalendar /></div>}
    </div>
  </>
}
