import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronRight } from 'lucide-react'
import { cardsIn } from '../lib/board'
import { byDue, byTime } from '../lib/busy'
import { gap, plus, sundayOf } from '../lib/dates'
import type { Area, Chat, Item, Tab } from '../lib/types'
import { usePlanner } from '../store'
import { AddTask } from './Bits'
import { ChatCard } from './Board'
import { Row } from './Row'

/** The list beside the calendar. Dropping a task anywhere on it takes the task off the calendar. */
function Pane({ to, children }: { to: string; children: ReactNode }) {
  const { setNodeRef, isOver, active } = useDroppable({ id: `off|${to}` }), off = isOver && active?.data.current?.onCalendar
  const [width, setWidth] = useState<number | null>(() => Number(localStorage.listWidth) || null)
  return <>
    <section ref={setNodeRef} className="pane page" data-over={off || undefined} style={width ? { '--list': `${width}px` } as CSSProperties : undefined}>{children}</section>
    <Divider width={width} set={w => { setWidth(w); if (w) localStorage.listWidth = w; else localStorage.removeItem('listWidth') }} />
  </>
}

const NARROWEST = 240, CALENDAR = 520 // the same limits as .pane in style.css

/** The line between the list and the calendar. Drag it or use the arrow keys; double-click puts it back. The width is kept for every page. */
function Divider({ width, set }: { width: number | null; set: (w: number | null) => void }) {
  const line = useRef<HTMLDivElement>(null), grab = useRef<number | null>(null)
  const now = () => line.current!.previousElementSibling!.getBoundingClientRect().width
  const to = (w: number) => set(Math.round(Math.max(NARROWEST, Math.min(w, line.current!.parentElement!.clientWidth - CALENDAR))))
  return <div ref={line} className="divider" role="separator" aria-orientation="vertical" aria-label="List width" aria-valuemin={NARROWEST} aria-valuenow={width ?? undefined} tabIndex={0} title="Drag to resize. Double-click to reset."
    onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); grab.current = e.clientX - now() }}
    onPointerMove={e => { if (grab.current !== null) to(e.clientX - grab.current) }}
    onLostPointerCapture={() => { grab.current = null }}
    onDoubleClick={() => set(null)}
    onKeyDown={e => {
      if (e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      e.preventDefault(); to(now() + (e.key === 'ArrowLeft' ? -16 : 16))
    }} />
}
type Show = ('day' | 'next' | 'time')[]
/** One heading and its tasks. With `fold`, the heading opens and closes it, and the browser remembers. */
function Group({ name, items, late, plain, fold, shut, show = ['next', 'day', 'time'] }: { name: string; items: Item[]; late?: boolean; plain?: boolean; fold?: boolean; shut?: boolean; show?: Show }) {
  if (!items.length) return null
  const list = <div className="drop">{items.map(i => <Row key={i.id} item={i} show={show} />)}</div>
  if (fold) return <Fold name={name} n={items.length} shut={shut} plain={plain}>{list}</Fold>
  return <div className="bunch" data-plain={plain || undefined}><h2 data-late={late || undefined}>{name}<small>{items.length}</small></h2>{list}</div>
}
function Fold({ name, n, shut = false, plain, children }: { name: string; n: number; shut?: boolean; plain?: boolean; children: ReactNode }) {
  const key = `fold ${name}`, [open, setOpen] = useState(() => (localStorage[key] ?? (shut ? 'shut' : 'open')) === 'open')
  return <div className="bunch" data-plain={plain || undefined}><h2><button className="fold" aria-expanded={open} onClick={() => { localStorage[key] = open ? 'shut' : 'open'; setOpen(!open) }}><ChevronRight size={14} />{name}<small>{n}</small></button></h2>{open && children}</div>
}

/** Chats without a card yet. Drag one onto the calendar to set aside time for it. */
function ChatGroup({ chats, named }: { chats: Chat[]; named?: boolean }) {
  const [all, setAll] = useState(false), shown = all ? chats : chats.slice(0, 12)
  if (!chats.length) return null
  return <Fold name="Claude chats" n={chats.length} shut><div className="cards-list">{shown.map(c => <ChatCard key={c.id} chat={c} label={named ? c.tab : ''} />)}</div>{chats.length > shown.length && <button className="link" onClick={() => setAll(true)}>Show {chats.length - shown.length} older</button>}</Fold>
}

const newest = (a: Item, b: Item) => b.done.localeCompare(a.done)

/** Class work, in the order it's due. */
export function Assignments({ items, chats, project }: { items: Item[]; chats: Chat[]; project: string }) {
  const p = usePlanner(), mine = items.filter(i => i.status !== 'Done').sort((a, b) => byDue(a, b) || byTime(a, b)), end = plus(sundayOf(p.today), 7), within = (a: string, b: string) => mine.filter(i => i.due && i.due >= a && i.due < b)
  return (
    <Pane to="">
      <AddTask area="Classes" project={project || undefined} />
      {!mine.length && <p className="empty">No assignments right now. New ones come in from Canvas and Gradescope, or add your own, such as “ENGR 110 reading due Tuesday”.</p>}
      <Group name="Overdue" items={within('', p.today)} late />
      <Group name="Due this week" items={within(p.today, end)} />
      <Group name="Due next week" items={within(end, plus(end, 7))} />
      <Group name="Due later" items={within(plus(end, 7), '9')} />
      <Group name="No due date" items={mine.filter(i => !i.due)} />
      <Group name="Finished in the last two weeks" items={items.filter(i => i.status === 'Done' && i.done && gap(i.done, p.today) < 14).sort(newest)} />
      <ChatGroup chats={chats} />
    </Pane>
  )
}

const PARTS = [['school', 'School assignments'], ['software', 'Software projects'], ['engineering', 'Engineering projects'], ['rest', 'Other']] as const

/** The main page's list: every open task from every page. What needs a time comes first. */
export function Everything({ chats }: { chats: Chat[] }) {
  const p = usePlanner(), group = new Map(p.state.tabs.map(t => [t.name, t.group])), place = new Map(p.state.tabs.map((t, n) => [t.name, n]))
  const used = new Set<Item>(), pick = (f: (i: Item) => unknown) => p.live.filter(i => !used.has(i) && f(i) && used.add(i))
  const left = pick(i => p.late.includes(i)).sort((a, b) => a.day.localeCompare(b.day) || byTime(a, b)), week = pick(i => i.day === 'This week'), soon = pick(i => !i.day && i.due && gap(p.today, i.due) <= 10).sort(byDue)
  const rest = pick(i => !i.day && i.status !== 'Later').sort((a, b) => place.get(a.tab)! - place.get(b.tab)! || byDue(a, b)), later = pick(i => !i.day)
  return (
    <Pane to="This week">
      <AddTask />
      <Group name="From earlier days" items={left} late show={['day']} />
      <Group name="This week" items={week} show={[]} />
      <Group name="Due soon" items={soon} show={[]} />
      {PARTS.map(([g, name]) => <Group key={g} name={name} fold items={rest.filter(i => (i.area === 'Classes' ? 'school' : group.get(i.tab) ?? 'rest') === g)} show={[]} />)}
      <Group name="Later" fold shut items={later} show={[]} />
      <ChatGroup chats={chats} named />
    </Pane>
  )
}

/** Beside a page's calendar: its cards by status. */
export function ProjectTasks({ items, chats, tab, area }: { items: Item[]; chats: Chat[]; tab?: Tab; area?: Area }) {
  const p = usePlanner(), live = items.filter(i => i.status !== 'Done')
  return (
    <Pane to="">
      <AddTask area={tab?.area ?? area} project={tab?.project} />
      {!live.length && <p className="empty">Nothing open here.</p>}
      {(['To do', 'In progress', 'Later'] as const).map(c => <Group key={c} name={c} items={cardsIn(live, c, p.state.order)} plain={!!tab} />)}
      <ChatGroup chats={chats} named={!tab} />
    </Pane>
  )
}
