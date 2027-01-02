import { useDraggable, useDroppable } from '@dnd-kit/core'
import { Check, Plus } from 'lucide-react'
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { between, inTime, isOver, lengthOf, type Block, type DayInfo } from '../lib/busy'
import { hueOf } from '../lib/color'
import { clock, dayLabel, fromMin, iso, range } from '../lib/dates'
import { shortName, type Item } from '../lib/types'
import { keepPlace, pinch, setZoom, shownHours, toSave, useZoom, WHOLE } from '../lib/zoom'
import { eventTimes, movedTo, usePlanner } from '../store'
import { CheckOff } from './Row'

/** Where a held task would land: before the row at `index`, starting at `minute`. */
export const AimContext = createContext<{ day: string; index: number; minute: number; length: number; hue: string } | null>(null)
/** How tall one hour is drawn, in pixels. Zooming changes it. */
const HourContext = createContext(64)
const SHORTEST = 26
const lasts = (m: number) => (m < 60 ? `${m} min` : `${+(m / 60).toFixed(2)} h`)

/** One to-do list per day, in time order. Longer things are taller. Pinch to make them all larger. */
export function Days({ days }: { days: string[] }) {
  const p = usePlanner(), box = useRef<HTMLDivElement>(null), [tall, setTall] = useState(0), shown = shownHours(useZoom(), WHOLE), hour = Math.max(tall, 48 * WHOLE) / shown
  const at = useRef<number | null>(null), was = useRef(hour), live = useRef(shown)
  useLayoutEffect(() => { live.current = shown })
  useLayoutEffect(() => { // how much room there is
    const el = box.current!, size = () => setTall(el.clientHeight), seen = new ResizeObserver(size)
    size(); seen.observe(el)
    return () => seen.disconnect()
  }, [])
  useLayoutEffect(() => { // what's under the fingers stays about there
    const el = box.current!, y = at.current ?? 0
    if (was.current !== hour) el.scrollTop = keepPlace(((el.scrollTop + y) / was.current) * 60, 0, hour, y)
    was.current = hour; at.current = null
  }, [hour])
  useEffect(() => { // start at the top, or lower when today has already gone past the bottom of the screen
    const el = box.current!, now = el.querySelector<HTMLElement>('.now'), y = now ? now.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop : 0
    el.scrollTo({ top: y > el.clientHeight * 0.7 ? y - el.clientHeight * 0.3 : 0 })
  }, [days[0], days.length, !!tall]) // eslint-disable-line
  useEffect(() => { // Chrome sends a trackpad pinch as a wheel with ctrl held; Safari has its own events for it
    const el = box.current!, area = el.closest<HTMLElement>('.days-view') ?? el
    let frame = 0, next = 0, begun = 0
    const zoom = (hours: number, y: number) => {
      next = hours
      const r = el.getBoundingClientRect()
      at.current ??= Math.min(Math.max(y - r.top, 0), r.height)
      frame ||= requestAnimationFrame(() => {
        frame = 0
        const save = toSave(next, WHOLE)
        if (shownHours(save, WHOLE) === live.current) at.current = null
        setZoom(save)
      })
    }
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); zoom(pinch(frame ? next : live.current, e.deltaMode ? e.deltaY * 16 : e.deltaY, WHOLE), e.clientY) }
    const start = (e: Event) => { e.preventDefault(); begun = live.current }
    const change = (e: Event) => { e.preventDefault(); const g = e as Event & { scale: number; clientY: number }; zoom(shownHours(begun / g.scale, WHOLE), g.clientY) }
    area.addEventListener('wheel', wheel, { passive: false }); area.addEventListener('gesturestart', start); area.addEventListener('gesturechange', change)
    return () => { cancelAnimationFrame(frame); area.removeEventListener('wheel', wheel); area.removeEventListener('gesturestart', start); area.removeEventListener('gesturechange', change) }
  }, [])
  return <HourContext value={hour}><div className="days" ref={box}>{days.map(d => <DayList key={d} day={d} info={p.info(d)} />)}</div></HourContext>
}

function DayList({ day, info }: { day: string; info: DayInfo }) {
  const p = usePlanner(), aim = useContext(AimContext), { setNodeRef } = useDroppable({ id: `time|${day}` }), blocks = inTime(info.blocks), here = aim?.day === day ? aim : null
  const next = day === p.today ? blocks.findIndex(b => b.from > p.now) : -1, now = day !== p.today ? -1 : next < 0 ? blocks.length : next
  const add = () => { const last = blocks.at(-1); p.edit({ fresh: { day, time: fromMin(between(last ?? null, null, 30, p.state.settings.dayStart * 60, day === p.today ? p.now : undefined)), minutes: 30 } }) }
  const marks = (n: number) => <>{n === now && <i className="now" title={`It’s ${clock(fromMin(p.now))}`} />}{here?.index === n && <i className="aim" data-p={here.hue}><b>{range(here.minute, here.minute + here.length)}</b></i>}</>
  return (
    <div ref={setNodeRef} data-list={day} className="day-list" data-today={day === p.today || undefined} data-past={day < p.today || undefined} role="list" aria-label={dayLabel(day, p.today)} onClick={e => { if (e.target === e.currentTarget) add() }}>
      {blocks.map((b, n) => <Fragment key={b.kind + b.id + (b.again ? 'again' : '') + (b.tail ? 'tail' : '')}>{marks(n)}<BlockView b={b} day={day} /></Fragment>)}
      {marks(blocks.length)}
      {info.loose.map(i => <Loose key={i.id} item={i} again={i.day !== day} />)}
      <button className="add-here" aria-label={`Add a task to ${dayLabel(day, p.today)}`} onClick={add}><Plus size={14} />Add</button>
    </div>
  )
}

/** A task for any time that day. It waits under the ones with a time. */
function Loose({ item, again }: { item: Item; again: boolean }) {
  const p = usePlanner(), HOUR = useContext(HourContext), { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `loose-${again ? 'again-' : ''}${item.id}`, data: { item, onCalendar: true }, disabled: again })
  const height = Math.max(SHORTEST, (lengthOf(item) / 60) * HOUR)
  return (
    <div ref={setNodeRef} role="listitem" className="block plan loose" data-p={hueOf(item)} data-again={again || undefined} data-size={sizeOf(height)} data-held={isDragging || undefined} data-picked={p.picked?.includes(item.id) || undefined} style={fits(height)} title={item.title} onContextMenu={p.menuFor({ item })} {...listeners}>
      {!again && <CheckOff item={item} />}
      <button {...attributes} role="button" aria-roledescription="draggable task" onClick={e => p.tap(item, e)}><b>{shortName(item)}</b><span>Any time</span></button>
    </div>
  )
}
/** Low rows put the time beside the name. The name gets as many lines as fit. */
const LINE = 15.6, sizeOf = (h: number) => (h < 56 ? 'small' : undefined)
const fits = (h: number) => ({ height: h, '--lines': Math.max(1, Math.floor((h - 6 - (sizeOf(h) ? 0 : LINE)) / LINE)) }) as CSSProperties

function BlockView({ b, day }: { b: Block; day: string }) {
  const p = usePlanner(), HOUR = useContext(HourContext), item = b.item, [grow, setGrow] = useState<number | null>(null), start = useRef(0), resized = useRef(false), over = isOver(b)
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `block-${b.kind === 'hint' ? 'hint-' : ''}${b.again || b.tail || b.ev ? `${day}-${b.tail ? 'tail-' : ''}` : ''}${b.id}`, data: { item, ev: b.ev, block: true, onCalendar: true }, disabled: b.again || b.tail || (item ? over : !b.ev?.can) })
  const minutes = grow ?? b.to - b.from, h = Math.max(SHORTEST, (minutes / 60) * HOUR), size = sizeOf(h), loose = b.kind === 'hint'
  const inside = <><b>{item ? shortName(item) : b.title}</b><span>{b.tail ? `until ${clock(fromMin(b.to))}` : size ? clock(fromMin(b.from)) : range(b.from, b.end ?? b.from + minutes)}</span></>
  // the bottom edge changes how long it takes when dragged; a plain click there opens it like the rest of the row
  const handle = (save: (minutes: number) => void, open: (e: { metaKey: boolean }) => void) => <i className="grow" onPointerDown={e => { if (e.button) return; e.stopPropagation(); start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); setGrow(minutes) }}
    onPointerMove={e => grow !== null && setGrow(Math.max(15, Math.round((b.to - b.from + ((e.clientY - start.current) / HOUR) * 60) / 15) * 15))}
    onPointerUp={() => { resized.current = !!grow && grow !== b.to - b.from; if (resized.current) save(grow!); setGrow(null) }} onClick={e => { if (!resized.current) open(e) }} onPointerCancel={() => setGrow(null)} />
  const row = {
    ref: setNodeRef, role: 'listitem', 'data-p': b.hue, 'data-size': size, 'data-held': isDragging || undefined, style: fits(h),
    // read while dragging, to know what a task would land between
    'data-row': item?.id ?? b.ev!.id, 'data-from': b.from, 'data-to': b.to, 'data-loose': loose || undefined, 'data-fixed': over || b.again || b.tail || undefined,
    ...(item ? { onContextMenu: p.menuFor({ item }), 'data-picked': (!b.round && p.picked?.includes(item.id)) || undefined } : { onContextMenu: p.menuFor({ event: b.ev! }), 'data-declined': b.ev!.declined || undefined, 'data-free': !b.ev!.busy || undefined, title: [b.title, range(b.from, b.to), b.ev!.place, b.ev!.calendar].filter(Boolean).join('\n') }),
  }
  if (b.ev?.can) {
    const ev = b.ev, whole = iso(ev.start) === day && !b.tail && eventTimes(ev).end === movedTo(ev, day, b.from, b.to - b.from).end // not one that goes on tomorrow
    return (
      <div {...row} className="block event" data-can {...listeners}>
        <button {...attributes} role="button" aria-roledescription="draggable event" onClick={() => p.edit({ event: ev })}>{inside}</button>
        {whole && handle(m => { const c = movedTo(ev, day, b.from, m); if (ev.guests) p.edit({ event: ev, change: c }); else p.changeEvent(ev, c, `“${ev.title}” now takes ${lasts(m)}`) }, () => p.edit({ event: ev }))}
      </div>
    )
  }
  if (!item) return <div {...row} className="block event"><button onClick={p.menuFor({ event: b.ev! })}>{inside}</button></div>
  // the plan itself has moved on to its next day, so this one only opens its times
  if (b.round) return <div {...row} className="block plan" data-done title={`${item.title}\n${range(b.from, b.to)}`}><i className="check" data-on><Check size={10} strokeWidth={4} /></i><button aria-label={`${shortName(item)}, finished ${range(b.from, b.to)}. Change when`} onClick={() => p.fixRound(item, b.round!)}>{inside}</button></div>
  if (loose) return (
    <div {...row} className="block maybe" data-again={b.again || undefined} title={`${shortName(item)}\nNot on your calendar yet: ${range(b.from, b.from + lengthOf(item))}${item.due ? `, due ${dayLabel(item.due, p.today)}` : ''}`} {...listeners}>
      {!b.again && <CheckOff item={item} />}
      <button {...attributes} role="button" aria-roledescription="suggested time" onClick={e => p.tap(item, e)}>{inside}</button>
      <button className="keep" aria-label={`Accept ${shortName(item)} at ${clock(fromMin(b.from))}`} onClick={() => p.keep([{ item, day, from: b.from, again: !!b.again }])}>Accept</button>
    </div>
  )
  // the rest of a task that began the evening before, which has its check mark there
  if (b.again || b.tail) return <div {...row} className="block plan" data-again title={b.tail ? `${item.title}, from the evening before` : `${item.title}, again`}><button onClick={e => p.tap(item, e)}>{inside}</button></div>
  return (
    <div {...row} className="block plan" data-done={over || undefined} title={item.title} {...listeners}>
      <CheckOff item={item} />
      <button {...attributes} role="button" aria-roledescription="draggable task" onClick={e => p.tap(item, e)}>{inside}</button>
      {item.kind === 'plan' && !over && !b.end && handle(m => p.change([{ op: 'update', id: item.id, changes: { minutes: m } }], `“${item.title}” now takes ${lasts(m)}`), e => p.tap(item, e))}
    </div>
  )
}
