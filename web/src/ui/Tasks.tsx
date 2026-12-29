import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { cardsIn } from '../lib/board'
import { byDue, byTime, inOrder } from '../lib/busy'
import { gap, isDate, plus, sundayOf } from '../lib/dates'
import type { Area, Item, Tab } from '../lib/types'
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
      {!mine.length && <p className="empty">No assignments right now. New ones come in from Canvas and Gradescope, or add your own, such as “ENGR 110 reading due Tuesday”.</p>}
      <Group name="Overdue" items={within('', p.today)} late />
      <Group name="Due this week" items={within(p.today, end)} />
      <Group name="Due next week" items={within(end, plus(end, 7))} />
      <Group name="Due later" items={within(plus(end, 7), '9')} />
      <Group name="No due date" items={mine.filter(i => !i.due)} />
      <Group name="Finished in the last two weeks" items={items.filter(i => i.status === 'Done' && i.done && gap(i.done, p.today) < 14).sort(newest)} />
    </Pane>
  )
}

/** What the planner moved forward this morning, with a way back. */
function Moved() {
  const p = usePlanner(), o = p.state.organized
  if (!o?.moved.length || !o.undo || o.day !== p.today) return null
  const n = o.moved.length
  return <p className="moved" title={o.moved.map(m => m.title).join('\n')}><span>Moved {n} {n === 1 ? 'task' : 'tasks'} forward</span><button onClick={() => p.undoMoves(o.undo)}>Undo</button></p>
}

/** The main page's list: every open task from every page in the order to do them, then what's for later. */
export function Everything() {
  const p = usePlanner(), used = new Set<Item>(), pick = (f: (i: Item) => boolean) => inOrder(p.live.filter(i => !used.has(i) && f(i) && used.add(i)))
  const later = pick(i => i.status === 'Later'), by = (n: number) => pick(i => isDate(i.day) && i.day <= plus(p.today, n))
  const byDay = (list: Item[]) => list.sort((a, b) => (isDate(a.day) ? a.day : '9').localeCompare(isDate(b.day) ? b.day : '9')) // keeps the order within a day
  const today = by(0), tomorrow = by(1), week = byDay([...by(6), ...pick(i => i.day === 'This week')]), next = byDay(by(13)), after = byDay(pick(i => isDate(i.day)))
  return (
    <Pane to="This week">
      <AddTask />
      <Moved />
      <Select />
      {!p.live.length && <p className="empty">Nothing to do. Add a task above, or press Write plans.</p>}
      <Group name="Today" items={today} show={['time']} />
      <Group name="Tomorrow" items={tomorrow} show={['time']} />
      <Group name="This week" items={week} show={['day', 'time']} />
      <Group name="Next week" items={next} show={['day', 'time']} />
      <Group name="After that" items={after} show={['day', 'time']} />
      <Group name="No day yet" items={pick(() => true)} show={['day', 'time']} />
      <Group name="Later" items={byDay(later)} show={['day', 'time']} />
    </Pane>
  )
}

/** Beside a page's calendar: its cards by status. */
export function ProjectTasks({ items, tab, area }: { items: Item[]; tab?: Tab; area?: Area }) {
  const p = usePlanner(), live = items.filter(i => i.status !== 'Done')
  return (
    <Pane to="">
      <AddTask area={tab?.area ?? area} project={tab?.project} />
      <Select short />
      {!live.length && <p className="empty">Nothing open here.</p>}
      {(['To do', 'In progress', 'Later'] as const).map(c => <Group key={c} name={c} items={cardsIn(live, c, p.state.order)} plain={!!tab} />)}
    </Pane>
  )
}
