import { useDroppable } from '@dnd-kit/core'
import { format } from 'date-fns'
import type { CSSProperties } from 'react'
import { Flag, ZoomIn, ZoomOut } from 'lucide-react'
import { allDayEvents, daysFrom, pending } from '../lib/busy'
import { hueOf } from '../lib/color'
import { at, monthDays, plus } from '../lib/dates'
import { LEAST, setZoom, shownHours, stop, toSave, useZoom, WHOLE } from '../lib/zoom'
import { shortName } from '../lib/types'
import { SPANS, usePlanner } from '../store'
import { Fill, freeWords, Step } from './Bits'
import { Month } from './Month'
import { Days } from './Days'

/** The days in view, such as "Dec 29 – Jan 4". */
const daysName = (a: string, b: string) => `${format(at(a), 'MMM d')} – ${format(at(b), a.slice(0, 7) === b.slice(0, 7) ? 'd' : 'MMM d')}`

/** What's in view: the month, moving through it, how many days, and how close. */
function Bar({ days }: { days: string[] }) {
  const p = usePlanner(), month = p.span === 'month', hours = shownHours(useZoom(), WHOLE)
  const what = month ? 'month' : `${p.span} days`, zoom = (way: 1 | -1) => setZoom(toSave(stop(hours, WHOLE, way), WHOLE))
  return (
    <div className="cal-bar">
      <h1>{month ? format(at(p.day), 'MMMM yyyy') : daysName(days[0], days[days.length - 1])}</h1>
      <Step back={() => p.step(-1)} next={() => p.step(1)} now="Today" onNow={() => p.setDay(p.today)} names={[`Previous ${what}`, `Next ${what}`]} />
      {!month && <div className="step zoom"><button className="sq" aria-label="Make everything smaller" title="Smaller, or pinch your fingers together" disabled={hours >= WHOLE} onClick={() => zoom(1)}><ZoomOut size={15} /></button><button className="sq" aria-label="Make everything larger" title="Larger, or move two fingers apart" disabled={hours <= LEAST} onClick={() => zoom(-1)}><ZoomIn size={15} /></button></div>}
      <div className="seg" role="group" aria-label="Show">{SPANS.map(([v, name]) => <button key={v} aria-pressed={p.span === v} onClick={() => p.setSpan(v)}>{name}</button>)}</div>
    </div>
  )
}

/** A to-do list for each day, starting with today, or a whole month. It stays beside every list, so anything can be dragged onto it. */
export function WeekCalendar() {
  const p = usePlanner(), start = p.day, days = p.span === 'month' ? monthDays(start) : daysFrom(start, p.span)
  if (p.span === 'month') return <section className="days-view" aria-label="Month"><Bar days={days} /><Month days={days} month={start.slice(0, 7)} /></section>
  return (
    <section className="days-view" aria-label={`${p.span} days`} style={{ '--days': p.span } as CSSProperties}>
      <Bar days={days} />
      <div className="week-head">{days.map(d => <DayHead key={d} day={d} first={start} />)}</div>
      <Days days={days} />
    </section>
  )
}

/** The date, how full it is, and what isn't in its list: all-day events and deadlines. */
function DayHead({ day, first }: { day: string; first: string }) {
  const p = usePlanner(), info = p.info(day), past = day < p.today, maybe = pending(info), { setNodeRef, isOver } = useDroppable({ id: `day|${day}` })
  // a deadline is named here only when nothing on the calendar comes before it
  const due = p.live.filter(i => i.due === day && i.status !== 'Tentative' && i.day !== day && !(i.time && i.day < day) && ![...p.hints.on].some(([d, hs]) => d <= day && hs.some(h => h.item.id === i.id)))
  return (
    <div ref={setNodeRef} data-today={day === p.today || undefined} data-past={past || undefined} data-over={isOver || undefined}>
      <h2><span>{format(at(day), 'EEE')}</span> <b>{format(at(day), 'd')}</b></h2>
      <Fill info={info} past={past} />
      <p className="room" data-over={(!past && info.over > 0) || undefined}>{past ? '' : freeWords(info)}</p>
      <div className="any-time">
        {allDayEvents(day, info, first, p.today).map(({ name, ev }) => <button key={ev.id} className="all" data-p={ev.hue} data-declined={ev.declined || undefined} title={name} onContextMenu={p.menuFor({ event: ev })} onClick={ev.can ? () => p.edit({ event: ev }) : p.menuFor({ event: ev })}>{name}</button>)}
        {due.map(i => <button key={i.id} className="chip dueline" data-p={hueOf(i)} data-late={day <= p.today || undefined} title={`${i.title} is due`} onContextMenu={p.menuFor({ item: i })} onClick={e => p.tap(i, e)}><Flag size={10} /><span>{shortName(i)}</span></button>)}
        {!past && maybe.length > 1 && <button className="keep-all" title="Put these tasks on your calendar at the times below" onClick={() => p.keep(maybe)}>Accept all {maybe.length}</button>}
      </div>
    </div>
  )
}
