import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import type { DayInfo } from '../lib/busy'
import { hm, long } from '../lib/dates'
import { quickAdd } from '../lib/parse'
import type { Area } from '../lib/types'
import { usePlanner } from '../store'

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** How open a day still is, in a couple of words. */
export const freeWords = (i: DayInfo) => (i.over > 0 ? `${hm(i.over)} over` : i.open < 15 ? 'Full' : `${hm(i.open)} free`)

/** How full a day is: calendar events first, then your own plans. */
export function Fill({ info, past }: { info: DayInfo; past?: boolean }) {
  const total = Math.max(info.total, info.used, 1), pc = (m: number) => `${(m / total) * 100}%`
  return <div className="fill" data-over={(!past && info.over > 0) || undefined} role="img" aria-label={`${long(info.meets)} on your calendar and ${long(info.used - info.meets)} of tasks${past ? '' : `, ${long(info.open)} free`}`}
    title={`${hm(info.meets)} calendar, ${hm(info.used - info.meets)} tasks`}><i className="meets" style={{ width: pc(info.meets) }} /><i style={{ width: pc(info.used - info.meets) }} /></div>
}

export function Step({ back, next, now, onNow, names }: { back: () => void; next: () => void; now: string; onNow: () => void; names: [string, string] }) {
  return <div className="step"><button className="sq" aria-label={names[0]} onClick={back}><ChevronLeft size={16} /></button><button className="sq" aria-label={names[1]} onClick={next}><ChevronRight size={16} /></button><button className="btn plain" onClick={onNow}>{now}</button></div>
}

/** Type a plan right where it belongs. Dates, times and lengths in the words are understood. */
export function AddTask({ area, project, status, card }: { area?: Area; project?: string; status?: string; card?: boolean }) {
  const p = usePlanner(), [open, setOpen] = useState(false), [text, setText] = useState(''), box = useRef<HTMLInputElement>(null), saving = useRef(false)
  const save = async () => {
    const drafts = quickAdd(text, new Date(), p.state.names, { area })
    if (!drafts.length || saving.current) return
    saving.current = true
    const ok = await p.change(drafts.map(({ picked: _, ...fields }) => ({ op: 'create' as const, fields: { ...fields, ...(project !== undefined && { project }), ...(status && { status }) } })), drafts.length === 1 ? `Added “${drafts[0].title}”` : `Added ${drafts.length} tasks`)
    saving.current = false
    if (ok) { setText(''); box.current?.focus() }
  }
  if (!open) return <button className="add" onClick={() => setOpen(true)}><Plus size={15} /><span>{card ? 'Add a card' : area === 'Classes' ? 'Add assignment' : 'Add task'}</span></button>
  return <div className="add typing"><Plus size={15} /><input ref={box} autoFocus aria-label={area === 'Classes' ? 'New assignment' : 'New task'} placeholder={area === 'Classes' ? 'problem set 10 due Friday, 2 hours' : card ? 'What needs doing?' : 'gym at 6 for 1 hour'} value={text} onChange={e => setText(e.target.value)} onBlur={() => !text.trim() && setOpen(false)}
    onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() } if (e.key === 'Escape') { setText(''); setOpen(false) } }} />{text.trim() && <button className="link" onClick={save}>Add</button>}</div>
}
