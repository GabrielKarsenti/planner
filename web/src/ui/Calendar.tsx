import { useDroppable } from '@dnd-kit/core'
import { format } from 'date-fns'
import { Flag } from 'lucide-react'
import { allDayNames, daysFrom } from '../lib/busy'
import { at, sundayOf } from '../lib/dates'
import { shortName } from '../lib/types'
import { usePlanner } from '../store'
import { Fill, freeWords } from './Bits'
import { Chip } from './Row'
import { Timeline } from './Timeline'

/** The week. It stays beside every list, so anything can be dragged onto it. */
export function WeekCalendar() {
  const p = usePlanner(), start = sundayOf(p.day), days = daysFrom(start, 7)
  return (
    <section className="hours-week" aria-label="Week">
      <div className="week-head"><span />{days.map(d => <DayHead key={d} day={d} first={start} />)}</div>
      <Timeline days={days} />
    </section>
  )
}

/** The date, how full it is, and whatever has no hour: all-day events, deadlines, and tasks for any time that day. */
function DayHead({ day, first }: { day: string; first: string }) {
  const p = usePlanner(), info = p.info(day), past = day < p.today, { setNodeRef, isOver } = useDroppable({ id: `day|${day}` })
  const due = p.live.filter(i => i.due === day && i.day !== day)
  return (
    <div ref={setNodeRef} data-today={day === p.today || undefined} data-past={past || undefined} data-over={isOver || undefined}>
      <h2><span>{format(at(day), 'EEE')}</span> <b>{format(at(day), 'd')}</b></h2>
      <Fill info={info} past={past} />
      <p className="room" data-over={(!past && info.over > 0) || undefined}>{past ? '' : freeWords(info)}</p>
      <div className="any-time">
        {allDayNames(day, info, first, p.today).map(t => <span key={t} className="all" title={t}>{t}</span>)}
        {due.map(i => <button key={i.id} className="chip dueline" data-late={day <= p.today || undefined} title={`${i.title} is due`} onClick={() => p.edit({ item: i })}><Flag size={10} /><span>{shortName(i)}</span></button>)}
        {info.items.filter(i => !i.time).map(i => <Chip key={i.id} item={i} />)}
      </div>
    </div>
  )
}
