import { useDroppable } from '@dnd-kit/core'
import { format } from 'date-fns'
import { Flag } from 'lucide-react'
import { allDayEvents, daysFrom, pending } from '../lib/busy'
import { at } from '../lib/dates'
import { shortName } from '../lib/types'
import { usePlanner } from '../store'
import { Fill, freeWords } from './Bits'
import { Chip } from './Row'
import { Timeline } from './Timeline'

/** Seven days, starting with today. It stays beside every list, so anything can be dragged onto it. */
export function WeekCalendar() {
  const p = usePlanner(), start = p.day, days = daysFrom(start, 7)
  return (
    <section className="hours-week" aria-label="Week">
      <div className="week-head"><span />{days.map(d => <DayHead key={d} day={d} first={start} />)}</div>
      <Timeline days={days} />
    </section>
  )
}

/** The date, how full it is, and whatever has no hour: all-day events, deadlines, and tasks for any time that day. */
function DayHead({ day, first }: { day: string; first: string }) {
  const p = usePlanner(), info = p.info(day), past = day < p.today, maybe = pending(info), { setNodeRef, isOver } = useDroppable({ id: `day|${day}` })
  // a deadline is named here only when nothing on the calendar comes before it
  const due = p.live.filter(i => i.due === day && i.day !== day && !(i.time && i.day < day) && ![...p.hints.on].some(([d, hs]) => d <= day && hs.some(h => h.item.id === i.id)))
  return (
    <div ref={setNodeRef} data-today={day === p.today || undefined} data-past={past || undefined} data-over={isOver || undefined}>
      <h2><span>{format(at(day), 'EEE')}</span> <b>{format(at(day), 'd')}</b></h2>
      <Fill info={info} past={past} />
      <p className="room" data-over={(!past && info.over > 0) || undefined}>{past ? '' : freeWords(info)}</p>
      <div className="any-time">
        {allDayEvents(day, info, first, p.today).map(({ name, ev }) => (ev.can ? <button key={ev.id} className="all" title={name} onClick={() => p.edit({ event: ev })}>{name}</button> : <span key={ev.id} className="all" title={name}>{name}</span>))}
        {due.map(i => <button key={i.id} className="chip dueline" data-late={day <= p.today || undefined} title={`${i.title} is due`} onClick={() => p.edit({ item: i })}><Flag size={10} /><span>{shortName(i)}</span></button>)}
        {info.loose.filter(i => i.day === day).map(i => <Chip key={i.id} item={i} />)}
        {info.loose.filter(i => i.day !== day).map(i => <button key={i.id} className="chip" data-again data-area={i.area} title={`${i.title}, again`} onClick={() => p.edit({ item: i })}>{shortName(i)}</button>)}
        {!past && maybe.length > 1 && <button className="keep-all" title="Put these tasks on your calendar at the times below" onClick={() => p.keep(maybe)}>Accept all {maybe.length}</button>}
      </div>
    </div>
  )
}
