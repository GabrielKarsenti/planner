import { Search } from 'lucide-react'
import { useState } from 'react'
import { classOf, loose } from '../lib/chats'
import type { Area, Chat, Item, Tab } from '../lib/types'
import { usePlanner, type View } from '../store'
import { Board } from './Board'
import { WeekCalendar } from './Calendar'
import { SchoolSync } from './School'
import { Assignments, Everything, ProjectTasks } from './Tasks'

/** The main page: everything open on the left, the week on the right. */
export function WeekPage() {
  const p = usePlanner()
  return <div className="desk"><Everything chats={loose(p.state.chats, p.items)} /><WeekCalendar /></div>
}

const PAGES = {
  assignments: { group: 'school', all: 'All classes', find: 'Find an assignment', area: 'Classes' },
  software: { group: 'software', all: 'All software', find: 'Find a card', area: 'Projects' },
  engineering: { group: 'engineering', all: 'All engineering', find: 'Find a card', area: 'Projects' },
  other: { group: 'rest', all: 'All other', find: 'Find a card', area: undefined },
} satisfies Record<Exclude<View, 'week' | 'write'>, { group: Tab['group']; all: string; find: string; area?: Area }>

/** A page of boards: one for each class, project or other section, with that section's Claude chats beside its cards. */
export function BoardsPage() {
  const p = usePlanner(), page = PAGES[p.view as Exclude<View, 'week' | 'write'>], school = page.group === 'school', [find, setFind] = useState(''), words = find.trim().toLowerCase()
  const { courses } = p.state.names, classes = [...new Set([...courses, ...p.items.filter(i => i.area === 'Classes' && i.project !== 'School').map(i => i.project).filter(Boolean)])].sort()
  const tabs: Tab[] = school ? classes.map(c => ({ name: c, group: 'school', area: 'Classes', project: c })) : p.state.tabs.filter(t => t.group === page.group), names = new Set(tabs.map(t => t.name))
  const home = (i: Item) => (school ? i.project : i.tab), chatHome = (c: Chat) => (school ? classOf(c, classes) : c.tab)
  const items = p.items.filter(i => (school ? i.area === 'Classes' : names.has(i.tab))), chats = loose(p.state.chats, p.items).filter(c => (school ? c.tab === 'School' : names.has(c.tab)))
  const tab = words ? undefined : tabs.find(t => t.name === p.tab)
  const shown = words ? items.filter(i => `${i.title} ${i.project} ${i.tab} ${i.next}`.toLowerCase().includes(words)) : tab ? items.filter(i => home(i) === tab.name) : items
  const talks = words ? chats.filter(c => `${c.title} ${c.tab}`.toLowerCase().includes(words)) : tab ? chats.filter(c => chatHome(c) === tab.name) : chats
  const pick = (n: string) => { p.setTab(p.view, n); setFind('') }
  const open = (n?: string) => items.filter(i => i.status !== 'Done' && (n === undefined || home(i) === n)).length
  const asks = (n: string) => p.state.chats.some(c => c.asks && (school ? c.tab === 'School' : true) && chatHome(c) === n)
  return <>
    {school && <div className="strip"><SchoolSync /></div>}
    <div className="with-tabs">
      <nav className="tabs" aria-label={school ? 'Classes' : 'Projects'}>
        <label className="search"><Search size={14} /><input type="search" placeholder="Find" aria-label={page.find} value={find} onChange={e => setFind(e.target.value)} /></label>
        <button aria-current={(!words && !tab) || undefined} onClick={() => pick('')}><span>{page.all}</span>{open() > 0 && <small>{open()}</small>}</button>
        {tabs.map(t => <button key={t.name} aria-current={t === tab || undefined} onClick={() => pick(t.name)}><span title={t.name}>{t.name}</span>{asks(t.name) && <i className="asks" role="img" aria-label="A chat is waiting for you" title="A chat is waiting for you" />}{open(t.name) > 0 && <small>{open(t.name)}</small>}</button>)}
      </nav>
      {p.mode === 'board'
        ? <Board key={tab?.name ?? ''} items={shown} chats={talks} tab={tab} area={school ? 'Classes' : undefined} label={i => (tab ? ([tab.name, tab.project, tab.area].includes(i.project) ? '' : i.project) : home(i))} />
        : <div className="desk">{school ? <Assignments items={shown} chats={talks} project={tab?.name ?? ''} /> : <ProjectTasks items={shown} chats={talks} tab={tab} area={page.area} />}<WeekCalendar /></div>}
    </div>
  </>
}
