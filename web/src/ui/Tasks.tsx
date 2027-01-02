import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { cardsIn } from '../lib/board'
import { byDue, byTime, LISTS, waiting, type List } from '../lib/busy'
import { clock, gap, plus, sundayOf } from '../lib/dates'
import type { Item, Tab } from '../lib/types'
import { usePlanner } from '../store'
import { AddTask } from './Bits'
import { Row } from './Row'
import { Select } from './Several'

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
/** One heading and its tasks. */
function Group({ name, items, late, plain, show = ['next', 'day', 'time'] }: { name: string; items: Item[]; late?: boolean; plain?: boolean; show?: Show }) {
  if (!items.length) return null
  const list = <div className="drop">{items.map(i => <Row key={i.id} item={i} show={show} />)}</div>
  return <div className="bunch" data-plain={plain || undefined}><h2 data-late={late || undefined}>{name}<small>{items.length}</small></h2>{list}</div>
}
const newest = (a: Item, b: Item) => b.done.localeCompare(a.done)

/** Class work, in the order it's due. */
export function Assignments({ items, project }: { items: Item[]; project: string }) {
  const p = usePlanner(), mine = items.filter(i => i.status !== 'Done').sort((a, b) => byDue(a, b) || byTime(a, b)), end = plus(sundayOf(p.today), 7), within = (a: string, b: string) => mine.filter(i => i.due && i.due >= a && i.due < b)
  return (
    <Pane to="">
      <AddTask area="Classes" project={project || undefined} />
      <Select short />
      {!mine.length && <p className="empty">No assignments right now. New ones come in from Canvas and Gradescope, or add your own, such as “BIO 110 reading due Tuesday”.</p>}
      <Group name="Overdue" items={within('', p.today)} late />
      <Group name="Due this week" items={within(p.today, end)} />
      <Group name="Due next week" items={within(end, plus(end, 7))} />
      <Group name="Due later" items={within(plus(end, 7), '9')} />
      <Group name="No due date" items={mine.filter(i => !i.due)} />
      <Group name="Finished in the last two weeks" items={items.filter(i => i.status === 'Done' && i.done && gap(i.done, p.today) < 14).sort(newest)} />
    </Pane>
  )
}

/** What the planner moved this morning, with a way back. */
function Moved() {
  const p = usePlanner(), o = p.state.organized
  if (!o?.moved.length || !o.undo || o.day !== p.today) return null
  const off = o.moved.filter(m => !m.to).length, on = o.moved.length - off, tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`
  return <p className="moved" title={o.moved.map(m => m.title).join('\n')}><span>Moved {[on && `${tasks(on)} forward`, off && `${tasks(off)} back to this list`].filter(Boolean).join(' and ')}</span><button onClick={() => p.undoMoves(o.undo)}>Undo</button></p>
}

/** What the planner saw him finish, with a way back, and up to three it isn't sure of. */
function Noticed() {
  const p = usePlanner(), n = p.state.noticed
  if (!n) return null
  const list = (how: string) => { const t = n.items.filter(i => i.how === how); return t.length ? `${how === 'checked' ? 'Checked off' : 'Added as done:'} “${t[0].title}”${t.length > 1 ? ` and ${t.length - 1} more` : ''}` : '' }
  return <>
    {!!n.undo && !!n.items.length && <p className="moved" title={n.items.map(i => `${i.title}\n“${i.why}”`).join('\n\n')}><span>{[list('checked'), list('added')].filter(Boolean).join('. ')}</span><button onClick={() => p.undoMoves(n.undo)}>Undo</button></p>}
    {n.maybe.map(m => <div key={m.id} className="moved ask" role="group" aria-label={`Did you do this? ${m.title}`} title={`“${m.why}”`}><span><b>Did you do this?</b> {m.title}</span><button onClick={() => p.answer(m.id, true)}>Yes, {clock(m.ended)}</button><button onClick={() => p.answer(m.id, false)}>Not yet</button></div>)}
  </>
}

const EMPTY: Record<List, string> = { 'To do soon': 'Nothing waiting. Drag a task here to take it off the calendar.', 'To do later': 'Drag a task here to put it off.', Tentative: 'For what waits on a reply or may not happen.' }
/** How many tasks a list shows at first, so all three stay within reach. */
const FIRST = 6
/** One of the three lists. It stays when it's empty, so there's always somewhere to drop a task. What he just added or dropped here is never folded away. */
function Waiting({ name, items }: { name: List; items: Item[] }) {
  const p = usePlanner(), { setNodeRef, isOver } = useDroppable({ id: `list|${name}` }), [all, setAll] = useState(false), shown = items.filter((i, n) => all || n < FIRST || p.justNow(i))
  return (
    <section ref={setNodeRef} className="bunch" aria-label={name}><h2>{name}<small>{items.length}</small></h2>
      <div className="drop" data-over={isOver || undefined}>{items.length ? shown.map(i => <Row key={i.id} item={i} show={['day', 'time']} />) : <p className="empty">{EMPTY[name]}</p>}</div>
      {items.length > (all ? FIRST : shown.length) && <button className="more-rows" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
    </section>
  )
}

/** The main page's list: every open task that isn't on the calendar, by how soon it should be done. */
export function Everything() {
  const p = usePlanner(), left = waiting(p.live, p.today, p.hints)
  return (
    <Pane to="">
      <AddTask />
      <Moved />
      <Noticed />
      <Select />
      {LISTS.map(l => <Waiting key={l} name={l} items={left[l]} />)}
    </Pane>
  )
}

/** Beside a page's calendar: its cards by status. */
export function ProjectTasks({ items, tab, among }: { items: Item[]; tab?: Tab; among?: Tab[] }) {
  const p = usePlanner(), live = items.filter(i => i.status !== 'Done')
  return (
    <Pane to="">
      <AddTask area={tab?.area} project={tab?.project} among={among} />
      <Select short />
      {!live.length && <p className="empty">Nothing open here.</p>}
      {(['To do', 'In progress', 'Later', 'Tentative'] as const).map(c => <Group key={c} name={c} items={cardsIn(live, c, p.state.order)} plain={!!tab} />)}
    </Pane>
  )
}
