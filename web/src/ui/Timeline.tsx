import { useDraggable, useDroppable } from '@dnd-kit/core'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { hoursFor, lengthOf, type Block, type DayInfo } from '../lib/busy'
import { clock, dayLabel, fromMin, hourName } from '../lib/dates'
import { shortName, type Item } from '../lib/types'
import { keepPlace, pinch, setZoom, shownHours, toSave, useZoom } from '../lib/zoom'
import { eventTimes, usePlanner } from '../store'
import { CheckOff } from './Row'

export const AimContext = createContext<{ day: string; minute: number; length: number; hue: string } | null>(null)
/** How tall one hour is drawn, in pixels. Zooming changes it. */
const HourContext = createContext(56)
const range = (a: number, b: number) => `${clock(fromMin(a)).replace(a < 720 === b < 720 ? / [AP]M$/ : /$^/, '')} to ${clock(fromMin(b % 1440))}`

/** Hours down the side, one column per day. Drop a plan on it to give it a time. Pinch to see fewer hours, larger. */
export function Timeline({ days }: { days: string[] }) {
  const p = usePlanner(), box = useRef<HTMLDivElement>(null), infos = days.map(p.info), [from, to] = hoursFor(infos, p.state.settings), whole = (to - from) / 60
  const [tall, setTall] = useState(0), shown = shownHours(useZoom(), whole), hour = tall ? tall / shown : 56, hours = Array.from({ length: whole }, (_, i) => from / 60 + i)
  const at = useRef<{ minute: number; y: number } | null>(null), was = useRef({ hour, from }), live = useRef({ hours: shown, whole, from, hour })
  useLayoutEffect(() => { live.current = { hours: shown, whole, from, hour } })
  useLayoutEffect(() => { // how tall the grid is
    const el = box.current!, size = () => setTall(el.clientHeight), seen = new ResizeObserver(size)
    size(); seen.observe(el)
    return () => seen.disconnect()
  }, [])
  useLayoutEffect(() => { // the time under the fingers stays there, or the time at the top when nothing is pinched
    const el = box.current!, old = was.current, a = at.current ?? { minute: old.from + (el.scrollTop / old.hour) * 60, y: 0 }
    if (old.hour !== hour || old.from !== from) el.scrollTop = keepPlace(a.minute, from, hour, a.y)
    was.current = { hour, from }; at.current = null
  }, [hour, from])
  useEffect(() => { // start at now, or at the first thing that day
    const first = Math.min(...infos.flatMap(i => i.blocks.map(b => b.from)), to), start = !days.includes(p.today) ? first - 30 : days.length > 1 ? Math.min(p.now - 60, first - 30) : p.now - 60
    box.current?.scrollTo({ top: ((start - from) / 60) * live.current.hour })
  }, [days[0], days.length, !!tall]) // eslint-disable-line
  useEffect(() => { // Chrome sends a trackpad pinch as a wheel with ctrl held; Safari has its own events for it
    const el = box.current!, area = el.closest<HTMLElement>('.hours-week') ?? el
    let frame = 0, next = 0, begun = 0
    const zoom = (hours: number, y: number) => {
      next = hours
      const r = el.getBoundingClientRect(), v = live.current, inside = Math.min(Math.max(y - r.top, 0), r.height)
      at.current ??= { minute: v.from + ((el.scrollTop + inside) / v.hour) * 60, y: inside }
      frame ||= requestAnimationFrame(() => {
        frame = 0
        const save = toSave(next, live.current.whole)
        if (shownHours(save, live.current.whole) === live.current.hours) at.current = null
        setZoom(save)
      })
    }
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); zoom(pinch(frame ? next : live.current.hours, e.deltaMode ? e.deltaY * 16 : e.deltaY, live.current.whole), e.clientY) }
    const start = (e: Event) => { e.preventDefault(); begun = live.current.hours }
    const change = (e: Event) => { e.preventDefault(); const g = e as Event & { scale: number; clientY: number }; zoom(shownHours(begun / g.scale, live.current.whole), g.clientY) }
    area.addEventListener('wheel', wheel, { passive: false }); area.addEventListener('gesturestart', start); area.addEventListener('gesturechange', change)
    return () => { cancelAnimationFrame(frame); area.removeEventListener('wheel', wheel); area.removeEventListener('gesturestart', start); area.removeEventListener('gesturechange', change) }
  }, []) // eslint-disable-line
  const parts = hour >= 200 ? 4 : hour >= 90 ? 2 : 1 // more lines and times as the hours grow
  return (
    <HourContext value={hour}>
      <div className="timeline" ref={box}>
        <div className="lines" aria-hidden style={{ height: whole * hour }}>{hours.flatMap((h, i) => Array.from({ length: parts }, (_, n) => <i key={`${h}|${n}`} data-part={n || undefined} style={{ top: (i + n / parts) * hour }} />))}</div>
        <div className="hours" aria-hidden style={{ height: whole * hour }}>{hours.flatMap((h, i) => Array.from({ length: parts }, (_, n) => <span key={`${h}|${n}`} data-part={n || undefined} style={{ top: (i + n / parts) * hour }}>{n ? clock(fromMin(h * 60 + (n * 60) / parts)).replace(/ [AP]M$/, '') : hourName(h)}</span>))}</div>
        {days.map((d, i) => <Column key={d} day={d} info={infos[i]} from={from} to={to} />)}
      </div>
    </HourContext>
  )
}

function Column({ day, info, from, to }: { day: string; info: DayInfo; from: number; to: number }) {
  const p = usePlanner(), HOUR = useContext(HourContext), aim = useContext(AimContext), { setNodeRef } = useDroppable({ id: `time|${day}`, data: { from, to } }), y = (m: number) => ((m - from) / 60) * HOUR
  return (
    <div ref={setNodeRef} data-hours={day} className="col-hours" data-today={day === p.today || undefined} style={{ height: y(to) }} onClick={e => {
      if (e.target !== e.currentTarget) return
      const m = from + ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR) * 60
      p.edit({ fresh: { day, time: fromMin(Math.floor(m / 30) * 30), minutes: 30 } })
    }}>
      {info.blocks.map(b => <BlockView key={b.kind + b.id + (b.again ? 'again' : '')} b={b} day={day} top={y(b.from)} height={((b.to - b.from) / 60) * HOUR} />)}
      {day === p.today && p.now >= from && p.now <= to && <i className="now" style={{ top: y(p.now) }} />}
      {aim?.day === day && <i className="aim" data-p={aim.hue} style={{ top: y(aim.minute), height: Math.max(18, (Math.min(aim.length, to - aim.minute) / 60) * HOUR - 2) }}><b>{range(aim.minute, aim.minute + aim.length)}</b></i>}
    </div>
  )
}

function BlockView({ b, day, top, height }: { b: Block; day: string; top: number; height: number }) {
  const p = usePlanner(), HOUR = useContext(HourContext), item = b.item, [grow, setGrow] = useState<number | null>(null), start = useRef(0), resized = useRef(false)
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `block-${b.kind === 'hint' ? 'hint-' : ''}${b.again ? 'again-' : ''}${b.id}`, data: { item, ev: b.ev, block: true, onCalendar: true }, disabled: b.again || (item ? item.status === 'Done' : !b.ev?.can) })
  const minutes = grow ?? b.to - b.from, h = grow === null ? height : (grow / 60) * HOUR, wide = `calc(${100 / b.lanes}% - 3px)`, size = h < 26 ? 'tiny' : h < 44 ? 'small' : undefined
  const inside = <><b>{item ? shortName(item) : b.title}</b><span>{size ? clock(fromMin(b.from)) : range(b.from, b.from + minutes)}</span></>
  // the bottom edge changes how long it takes when dragged; a plain click there opens it like the rest of the box
  const handle = (save: (minutes: number) => void, open: (e: { metaKey: boolean }) => void) => <i className="grow" onPointerDown={e => { if (e.button) return; e.stopPropagation(); start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); setGrow(minutes) }}
    onPointerMove={e => grow !== null && setGrow(Math.max(15, Math.round((b.to - b.from + ((e.clientY - start.current) / HOUR) * 60) / 15) * 15))}
    onPointerUp={() => { resized.current = !!grow && grow !== b.to - b.from; if (resized.current) save(grow!); setGrow(null) }} onClick={e => { if (!resized.current) open(e) }} onPointerCancel={() => setGrow(null)} />
  const lasts = (m: number) => (m < 60 ? `${m} min` : `${+(m / 60).toFixed(2)} h`)
  const more = item ? { onContextMenu: p.menuFor({ item }), 'data-picked': p.picked?.includes(item.id) || undefined } : { onContextMenu: p.menuFor({ event: b.ev! }), 'data-declined': b.ev!.declined || undefined }
  const box = { top, height: Math.max(16, h - 2), left: `${(b.lane / b.lanes) * 100}%`, width: wide }
  if (b.ev?.can) {
    const ev = b.ev, whole = +ev.end - +ev.start === (b.to - b.from) * 60000
    return (
      <div ref={setNodeRef} className="block event" data-can data-p={b.hue} data-size={size} data-free={!ev.busy || undefined} data-held={isDragging || undefined} style={box} title={[b.title, range(b.from, b.to), ev.place, ev.calendar].filter(Boolean).join('\n')} {...more} {...listeners}>
        <button {...attributes} role="button" aria-roledescription="draggable event" onClick={() => p.edit({ event: ev })}>{inside}</button>
        {whole && handle(m => { const c = eventTimes({ ...ev, end: new Date(+ev.start + m * 60000) }); if (ev.guests) p.edit({ event: ev, change: c }); else p.changeEvent(ev, c, `“${ev.title}” now takes ${lasts(m)}`) }, () => p.edit({ event: ev }))}
      </div>
    )
  }
  if (item && b.kind === 'hint') return (
    <div ref={setNodeRef} className="block maybe" data-p={b.hue} data-size={size} data-held={isDragging || undefined} style={box} title={`${shortName(item)}\nNot on your calendar yet: ${range(b.from, b.from + lengthOf(item))}${item.due ? `, due ${dayLabel(item.due, p.today)}` : ''}`} {...more} {...listeners}>
      <button {...attributes} role="button" aria-roledescription="suggested time" onClick={e => p.tap(item, e)}>{inside}</button>
      <button className="keep" aria-label={`Accept ${shortName(item)} at ${clock(fromMin(b.from))}`} onClick={() => p.keep([{ item, day, from: b.from, again: !!b.again }])}>Accept</button>
    </div>
  )
  if (item && b.again) return <div className="block plan" data-again data-p={b.hue} data-size={size} style={box} title={`${item.title}, again`} {...more}><button onClick={e => p.tap(item, e)}>{inside}</button></div>
  if (!item) return <div className="block event" data-p={b.hue} data-size={size} data-free={(!b.ev?.busy) || undefined} style={box} title={[b.title, range(b.from, b.to), b.ev?.place, b.ev?.calendar].filter(Boolean).join('\n')} {...more}><button onClick={p.menuFor({ event: b.ev! })}>{inside}</button></div>
  return (
    <div ref={setNodeRef} className={`block ${b.kind}`} data-p={b.hue} data-done={item.status === 'Done' || undefined} data-size={size} data-held={isDragging || undefined} style={box} title={item.title} {...more} {...listeners}>
      {!size && <CheckOff item={item} />}
      <button {...attributes} role="button" aria-roledescription="draggable task" onClick={e => p.tap(item, e)}>{inside}</button>
      {item.kind === 'plan' && item.status !== 'Done' && handle(m => p.change([{ op: 'update', id: item.id, changes: { minutes: m } }], `“${item.title}” now takes ${lasts(m)}`), e => p.tap(item, e))}
    </div>
  )
}
export type { Item }
