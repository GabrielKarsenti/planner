import * as Popover from '@radix-ui/react-popover'
import { CalendarDays, Flag } from 'lucide-react'
import { useState } from 'react'
import { DayPicker } from 'react-day-picker'
import { daysFrom } from '../lib/busy'
import { at, clock, dayLabel, dueLabel, iso, isDate, readTime } from '../lib/dates'
import { usePlanner } from '../store'
import { freeWords } from './Bits'

function Month({ value, onPick }: { value: string; onPick: (d: string) => void }) {
  const p = usePlanner(), full = (d: Date) => { const i = p.info(iso(d)); return iso(d) >= p.today && i.share > 0.66 }, some = (d: Date) => { const i = p.info(iso(d)); return iso(d) >= p.today && i.share > 0.3 && i.share <= 0.66 }
  return <DayPicker mode="single" showOutsideDays weekStartsOn={0} selected={isDate(value) ? at(value) : undefined} defaultMonth={isDate(value) ? at(value) : at(p.today)} onSelect={d => d && onPick(iso(d))} modifiers={{ full, some }} modifiersClassNames={{ full: 'day-full', some: 'day-some' }} />
}

/** Picks the day a plan is for, showing how open each day is. */
export function DayButton({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const p = usePlanner(), [open, setOpen] = useState(false), [month, setMonth] = useState(false)
  const pick = (d: string) => { onChange(d); setOpen(false) }
  return (
    <Popover.Root open={open} onOpenChange={o => { setOpen(o); setMonth(false) }}>
      <Popover.Trigger className="field-btn" data-empty={!value || undefined}><CalendarDays size={14} />{value ? dayLabel(value, p.today) : 'Pick a day'}</Popover.Trigger>
      <Popover.Portal><Popover.Content className="pop day-pop" align="start" sideOffset={6} collisionPadding={12}>
        {month ? <Month value={value} onPick={pick} /> : <>
          {daysFrom(p.today, 7).map(d => <button key={d} className="pick" aria-pressed={d === value} onClick={() => pick(d)}><span>{dayLabel(d, p.today)}</span><small>{freeWords(p.info(d))}</small></button>)}
          <hr />
          <button className="pick" aria-pressed={value === 'This week'} onClick={() => pick('This week')}><span>Sometime this week</span></button>
          <button className="pick" aria-pressed={!value} onClick={() => pick('')}><span>No day yet</span></button>
          <button className="pick" onClick={() => setMonth(true)}><span>Another day…</span></button>
        </>}
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  )
}

export function DueButton({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const p = usePlanner(), [open, setOpen] = useState(false), pick = (d: string) => { onChange(d); setOpen(false) }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="field-btn" data-empty={!value || undefined} data-late={(value && value <= p.today) || undefined}><Flag size={14} />{value ? dueLabel(value, p.today) : 'No deadline'}</Popover.Trigger>
      <Popover.Portal><Popover.Content className="pop day-pop" align="start" sideOffset={6} collisionPadding={12}><Month value={value} onPick={pick} />{value && <button className="pick" onClick={() => pick('')}><span>No deadline</span></button>}</Popover.Content></Popover.Portal>
    </Popover.Root>
  )
}

/** A time you can just type: 6, 6:30 or 18:30. */
export function TimeField({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  const [text, setText] = useState<string | null>(null), [bad, setBad] = useState(false)
  const done = () => { if (text === null) return; const t = readTime(text); if (t === null) return setBad(true); setText(null); setBad(false); if (t !== value) onChange(t) }
  return <input className="time" aria-label="Time" aria-invalid={bad || undefined} title={bad ? 'Type a time like 6, 6:30 pm or 18:30' : undefined} placeholder="Any time" value={text ?? (value ? clock(value) : '')} onFocus={e => e.target.select()} onChange={e => { setText(e.target.value); setBad(false) }} onBlur={done}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done() } if (e.key === 'Escape' && text !== null) { e.stopPropagation(); setText(null); setBad(false) } }} />
}

const LENGTHS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480]
export function LengthSelect({ value, onChange }: { value: number | null; onChange: (m: number | null) => void }) {
  const all = value && !LENGTHS.includes(value) ? [...LENGTHS, value].sort((a, b) => a - b) : LENGTHS
  return <select aria-label="Length" value={value ?? ''} onChange={e => onChange(e.target.value ? +e.target.value : null)}><option value="">Estimate it</option>{all.map(m => <option key={m} value={m}>{m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`}</option>)}</select>
}

/** The day something was finished. It can be earlier, never later than today. */
export function DoneButton({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const p = usePlanner(), [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="field-btn"><CalendarDays size={14} />{dayLabel(value || p.today, p.today)}</Popover.Trigger>
      <Popover.Portal><Popover.Content className="pop day-pop" align="start" sideOffset={6} collisionPadding={12}><DayPicker mode="single" showOutsideDays weekStartsOn={0} selected={at(value || p.today)} defaultMonth={at(value || p.today)} disabled={{ after: at(p.today) }} onSelect={d => { if (d) onChange(iso(d)); setOpen(false) }} /></Popover.Content></Popover.Portal>
    </Popover.Root>
  )
}
