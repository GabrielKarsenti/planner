import * as Dialog from '@radix-ui/react-dialog'
import { Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { fromMin, iso, plus, toMin } from '../lib/dates'
import type { Ev } from '../lib/types'
import { eventTimes, usePlanner, type EventChange } from '../store'
import { LengthSelect } from './When'

/** One event from the calendar. Saving changes the real event. */
export function EventSheet() {
  const p = usePlanner(), e = p.editing && 'event' in p.editing ? p.editing : null
  return (
    <Dialog.Root open={!!e} onOpenChange={o => !o && p.edit(null)}>
      <Dialog.Portal><Dialog.Overlay className="veil" /><Dialog.Content className="sheet" aria-describedby={undefined} onOpenAutoFocus={ev => { ev.preventDefault(); (ev.currentTarget as HTMLElement).focus() }}>{e && <Sheet key={e.event.id} ev={e.event} moved={e.change} />}</Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  )
}

function Sheet({ ev, moved }: { ev: Ev; moved?: EventChange }) {
  const p = usePlanner(), was = eventTimes(ev), first = { ...was, ...moved }, wall = (t: string) => Date.parse(`${t}Z`) / 60000, days = Math.round((wall(was.end) - wall(was.start)) / 1440) // by the clock on the wall, so a clock change doesn't alter it
  const [title, setTitle] = useState(ev.title), [place, setPlace] = useState(ev.place), [day, setDay] = useState(first.start.slice(0, 10)), [time, setTime] = useState(first.start.slice(11)), [minutes, setMinutes] = useState(wall(first.end) - wall(first.start))
  const end = () => { const t = toMin(time) + minutes; return `${plus(day, Math.floor(t / 1440))}T${fromMin(t % 1440)}` }
  const times = ev.allDay ? { start: `${day}T00:00`, end: `${plus(day, days)}T00:00`, allDay: true } : { start: `${day}T${time}`, end: end(), allDay: false }
  const c: EventChange = { ...(title.trim() !== ev.title && { title: title.trim() }), ...(place.trim() !== ev.place && { place: place.trim() }), ...((times.start !== was.start || times.end !== was.end) && times) }, dirty = Object.keys(c).length > 0, ok = !!title.trim() && !!day && !!time
  const [busy, setBusy] = useState(false), save = async () => { if (!ok || !dirty || busy) return; setBusy(true); if (await p.changeEvent(ev, c, `Saved “${title.trim()}” in your calendar`)) p.edit(null); else setBusy(false) }
  return (
    <form data-p={ev.hue} onSubmit={e => { e.preventDefault(); save() }}>
      <header><Dialog.Title className="sr">Calendar event</Dialog.Title><span className="channel" data-p={ev.hue}>{ev.calendar}</span><Dialog.Close className="sq" aria-label="Close"><X size={18} /></Dialog.Close></header>
      <div className="sheet-body">
        <textarea className="big-title" aria-label="Name" rows={1} value={title} onChange={e => setTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
        <div className="facts">
          <label className="line"><span>Day</span><input type="date" className="field" value={day} min={plus(iso(new Date()), -3650)} onChange={e => setDay(e.target.value)} /></label>
          {!ev.allDay && <><label className="line"><span>Starts</span><input type="time" className="field" value={time} onChange={e => setTime(e.target.value)} /></label>
          <label className="line"><span>Length</span><LengthSelect value={minutes} onChange={m => m && setMinutes(m)} /></label></>}
        </div>
        <label className="line"><span>Place</span><input className="field full" value={place} onChange={e => setPlace(e.target.value)} /></label>
        {ev.repeats && <p className="hint">This event repeats. Only this day changes. To change them all, use Google Calendar.</p>}
        {!!ev.guests && <p className="hint" data-late>Other people are invited. Google may email them when you save or delete this, and it can’t be undone here.</p>}
      </div>
      <footer><button type="button" className="btn plain danger" onClick={() => { p.edit(null); p.changeEvent(ev, null, `Deleted “${ev.title}” from your calendar`) }}><Trash2 size={15} />Delete</button><button className="btn" disabled={!ok || !dirty || busy}>{busy ? 'Saving…' : 'Save changes'}</button></footer>
    </form>
  )
}
