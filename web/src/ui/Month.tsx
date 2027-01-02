import { useDraggable, useDroppable } from '@dnd-kit/core'
import { format } from 'date-fns'
import { Flag } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { inTime, isOver as over, type Block } from '../lib/busy'
import { hueOf } from '../lib/color'
import { at, clock, fromMin } from '../lib/dates'
import { shortName, type Ev, type Item } from '../lib/types'
import { usePlanner } from '../store'

const LINE = 20, HEAD = 30

/** A whole month, Sunday to Saturday. Drag a task to another day, or click a date to see its list. */
export function Month({ days, month }: { days: string[]; month: string }) {
  const box = useRef<HTMLDivElement>(null), weeks = days.length / 7, [fit, setFit] = useState(3)
  useLayoutEffect(() => {
    const el = box.current!, size = () => setFit(Math.max(1, Math.floor((el.clientHeight / weeks - HEAD) / LINE))), seen = new ResizeObserver(size)
    size(); seen.observe(el)
    return () => seen.disconnect()
  }, [weeks])
  return (
    <>
      <div className="month-head" aria-hidden>{days.slice(0, 7).map(d => <span key={d}>{format(at(d), 'EEE')}</span>)}</div>
      <div className="month" ref={box} style={{ gridTemplateRows: `repeat(${weeks}, minmax(${HEAD + LINE * 2}px, 1fr))` }}>{days.map(d => <Cell key={d} day={d} fit={fit} other={!d.startsWith(month)} />)}</div>
    </>
  )
}

function Cell({ day, fit, other }: { day: string; fit: number; other: boolean }) {
  const p = usePlanner(), info = p.info(day), { setNodeRef, isOver } = useDroppable({ id: `cell|${day}` })
  const due = p.live.filter(i => i.due === day && i.status !== 'Tentative' && i.day !== day && !info.hints.some(h => h.item.id === i.id))
  const lines = [
    ...info.allDay.map(ev => <EventLine key={`all-${ev.id}`} ev={ev} day={day} />),
    ...due.map(i => <button key={`due-${i.id}`} className="line-item due-line" data-p={hueOf(i)} data-late={day <= p.today || undefined} title={`${i.title} is due`} onContextMenu={p.menuFor({ item: i })} onClick={e => p.tap(i, e)}><Flag size={10} /><span>{shortName(i)}</span></button>),
    ...info.loose.map(i => <TaskLine key={`loose-${i.id}`} item={i} day={day} again={i.day !== day} />),
    ...inTime(info.blocks).filter(b => !b.tail).map(b => (b.ev ? <EventLine key={`ev-${b.id}`} ev={b.ev} day={day} b={b} /> : <TaskLine key={`${b.kind}-${b.id}${b.again ? '-again' : ''}`} item={b.item!} day={day} b={b} again={b.again} />)),
  ]
  const shown = lines.length > fit ? lines.slice(0, fit - 1) : lines, open = () => p.setSpan(2, day)
  return (
    <div ref={setNodeRef} className="cell" data-other={other || undefined} data-past={day < p.today || undefined} data-today={day === p.today || undefined} data-over={isOver || undefined} onClick={e => { if (e.target === e.currentTarget) p.edit({ fresh: { day, minutes: 30 } }) }}>
      <button className="date" aria-label={`Open ${format(at(day), 'EEEE, MMMM d')}`} title="See its list" onClick={open}>{at(day).getDate() === 1 ? format(at(day), 'MMM d') : format(at(day), 'd')}</button>
      {shown}
      {lines.length > shown.length && <button className="more" onClick={open}>{lines.length - shown.length} more</button>}
    </div>
  )
}

const When = ({ b }: { b?: Block }) => (b ? <time>{clock(fromMin(b.from)).replace(/ ([AP])M/, (_, x) => x.toLowerCase())}</time> : null)

function EventLine({ ev, day, b }: { ev: Ev; day: string; b?: Block }) {
  const p = usePlanner(), { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `month-${day}-${ev.id}`, data: { ev }, disabled: !ev.can })
  const props = { className: 'line-item event-line', 'data-p': ev.hue, 'data-solid': !b || undefined, 'data-declined': ev.declined || undefined, onContextMenu: p.menuFor({ event: ev }), 'data-held': isDragging || undefined, title: [ev.title, ev.place, ev.calendar].filter(Boolean).join('\n') }
  return ev.can ? <button ref={setNodeRef} {...props} {...attributes} {...listeners} role="button" aria-roledescription="draggable event" onClick={() => p.edit({ event: ev })}><When b={b} /><span>{ev.title}</span></button> : <button {...props} onClick={p.menuFor({ event: ev })}><When b={b} /><span>{ev.title}</span></button>
}

function TaskLine({ item, day, b, again }: { item: Item; day: string; b?: Block; again?: boolean }) {
  const p = usePlanner(), { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `month-${day}-${b?.id ?? item.id}`, data: { item, onCalendar: true }, disabled: again || item.status === 'Done' || !!b?.round }), maybe = b?.kind === 'hint', round = b?.round
  return <button ref={setNodeRef} className="line-item task-line" data-p={hueOf(item)} data-maybe={maybe || undefined} data-done={(b ? over(b) : item.status === 'Done') || undefined} data-held={isDragging || undefined} {...attributes} {...listeners} role="button" aria-roledescription="draggable task" title={maybe ? `${shortName(item)}\nNot on your calendar yet` : item.title} data-picked={p.picked?.includes(item.id) || undefined} onContextMenu={p.menuFor({ item })} onClick={e => (round ? p.fixRound(item, round) : p.tap(item, e))}><When b={b} /><span>{shortName(item)}</span></button>
}
