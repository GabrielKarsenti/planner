import { useDraggable, useDroppable } from '@dnd-kit/core'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { hoursFor, type Block, type DayInfo } from '../lib/busy'
import { clock, fromMin, hourName } from '../lib/dates'
import { shortName, type Item } from '../lib/types'
import { usePlanner } from '../store'
import { CheckOff } from './Row'

export const AimContext = createContext<{ day: string; minute: number; length: number; area: string } | null>(null)
const HOUR = 56, range = (a: number, b: number) => `${clock(fromMin(a)).replace(a < 720 === b < 720 ? / [AP]M$/ : /$^/, '')} to ${clock(fromMin(b % 1440))}`

/** Hours down the side, one column per day. Drop a plan on it to give it a time. */
export function Timeline({ days }: { days: string[] }) {
  const p = usePlanner(), box = useRef<HTMLDivElement>(null), infos = days.map(p.info), [from, to] = hoursFor(infos, p.state.settings), hours = Array.from({ length: (to - from) / 60 }, (_, i) => from / 60 + i)
  useEffect(() => { // start at now, or at the first thing that day
    const first = Math.min(...infos.flatMap(i => i.blocks.map(b => b.from)), to), start = !days.includes(p.today) ? first - 30 : days.length > 1 ? Math.min(p.now - 60, first - 30) : p.now - 60
    box.current?.scrollTo({ top: ((start - from) / 60) * HOUR })
  }, [days[0], days.length]) // eslint-disable-line
  return (
    <div className="timeline" ref={box}>
      <div className="hours" aria-hidden style={{ height: hours.length * HOUR }}>{hours.map((h, i) => <span key={h} style={{ top: i * HOUR }}>{hourName(h)}</span>)}</div>
      {days.map((d, i) => <Column key={d} day={d} info={infos[i]} from={from} to={to} />)}
    </div>
  )
}

function Column({ day, info, from, to }: { day: string; info: DayInfo; from: number; to: number }) {
  const p = usePlanner(), aim = useContext(AimContext), { setNodeRef } = useDroppable({ id: `time|${day}`, data: { from, to } }), y = (m: number) => ((m - from) / 60) * HOUR
  return (
    <div ref={setNodeRef} data-hours={day} className="col-hours" style={{ height: y(to) }} onClick={e => {
      if (e.target !== e.currentTarget) return
      const m = from + ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR) * 60
      p.edit({ fresh: { day, time: fromMin(Math.floor(m / 30) * 30), minutes: 30 } })
    }}>
      {info.blocks.map(b => <BlockView key={b.kind + b.id} b={b} top={y(b.from)} height={((b.to - b.from) / 60) * HOUR} />)}
      {day === p.today && p.now >= from && p.now <= to && <i className="now" style={{ top: y(p.now) }} />}
      {aim?.day === day && <i className="aim" data-area={aim.area} style={{ top: y(aim.minute), height: Math.max(18, (Math.min(aim.length, to - aim.minute) / 60) * HOUR - 2) }}><b>{range(aim.minute, aim.minute + aim.length)}</b></i>}
    </div>
  )
}

function BlockView({ b, top, height }: { b: Block; top: number; height: number }) {
  const p = usePlanner(), item = b.item, [grow, setGrow] = useState<number | null>(null), start = useRef(0)
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `block-${b.id}`, data: { item, block: true, onCalendar: true }, disabled: !item || item.status === 'Done' })
  const minutes = grow ?? b.to - b.from, h = grow === null ? height : (grow / 60) * HOUR, wide = `calc(${100 / b.lanes}% - 3px)`, size = h < 26 ? 'tiny' : h < 44 ? 'small' : undefined
  const inside = <><b>{item ? shortName(item) : b.title}</b><span>{size ? clock(fromMin(b.from)) : range(b.from, b.from + minutes)}</span></>
  const box = { top, height: Math.max(16, h - 2), left: `${(b.lane / b.lanes) * 100}%`, width: wide }
  if (!item) return <div className="block event" data-area={b.area} data-size={size} data-free={(!b.ev?.busy) || undefined} style={box} title={[b.title, range(b.from, b.to), b.ev?.place, b.ev?.calendar].filter(Boolean).join('\n')}>{inside}</div>
  return (
    <div ref={setNodeRef} className={`block ${b.kind}`} data-area={b.area} data-done={item.status === 'Done' || undefined} data-size={size} data-held={isDragging || undefined} style={box} title={item.title} {...listeners}>
      {!size && <CheckOff item={item} />}
      <button {...attributes} role="button" aria-roledescription="draggable task" onClick={() => p.edit({ item })}>{inside}</button>
      {item.kind === 'plan' && item.status !== 'Done' && <i className="grow" onPointerDown={e => { e.stopPropagation(); start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); setGrow(minutes) }}
        onPointerMove={e => grow !== null && setGrow(Math.max(15, Math.round((b.to - b.from + ((e.clientY - start.current) / HOUR) * 60) / 15) * 15))}
        onPointerUp={() => { if (grow && grow !== b.to - b.from) p.change([{ op: 'update', id: item.id, changes: { minutes: grow } }], `“${item.title}” now takes ${grow < 60 ? `${grow} min` : `${+(grow / 60).toFixed(2)} h`}`); setGrow(null) }} onPointerCancel={() => setGrow(null)} />}
    </div>
  )
}
export type { Item }
