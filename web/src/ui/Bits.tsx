import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { DayInfo } from '../lib/busy'
import { hm, long } from '../lib/dates'
import { elsewhere, general, lastPick, settle } from '../lib/home'
import { quickAdd } from '../lib/parse'
import type { Area, Tab } from '../lib/types'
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
/** `among` is for a page with several sections and none picked: the task goes to the one its words name, or stays on this page. */
export function AddTask({ area, project, status, card, among }: { area?: Area; project?: string; status?: string; card?: boolean; among?: Tab[] }) {
  const p = usePlanner(), [open, setOpen] = useState(false), [text, setText] = useState(''), box = useRef<HTMLInputElement>(null), [picked, setPicked] = useState(among && lastPick(among))
  const ask = !!among?.length && among[0].group !== 'school' && !general(among), named = useMemo(() => (ask && text.trim() ? quickAdd(text, new Date(), p.state.names, {})[0] : undefined), [ask, text, p.state.names]), to = named?.project ? among!.find(t => t.project === named.project) : picked
  const save = async () => {
    const drafts = quickAdd(text, new Date(), p.state.names, { area }).map(d => (among ? settle(d, among, picked) : d)), away = among && drafts.length === 1 ? elsewhere(drafts[0], among, p.state.tabs) : ''
    if (!drafts.length) return
    setText(''); box.current?.focus() // he may be typing the next one already
    const ok = await p.change(drafts.map(({ picked: _, ...fields }) => ({ op: 'create' as const, fields: { ...fields, ...(project !== undefined && { project }), ...(status && { status }) } })), drafts.length === 1 ? `Added “${drafts[0].title}”${away && ` to ${away}`}` : `Added ${drafts.length} tasks`)
    if (!ok) setText(next => [text, next].filter(x => x.trim()).join(' '))
  }
  if (!open) return <button className="add" onClick={() => setOpen(true)}><Plus size={15} /><span>{card ? 'Add a card' : area === 'Classes' ? 'Add assignment' : 'Add task'}</span></button>
  return <div className="add typing"><Plus size={15} /><input ref={box} autoFocus aria-label={area === 'Classes' ? 'New assignment' : 'New task'} placeholder={area === 'Classes' ? 'problem set 10 due Friday, 2 hours' : card ? 'What needs doing?' : 'gym at 6 for 1 hour'} value={text} onChange={e => setText(e.target.value)} onBlur={e => !text.trim() && !e.currentTarget.parentElement!.contains(e.relatedTarget) && setOpen(false)}
    onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() } if (e.key === 'Escape') { setText(''); setOpen(false) } }} />{text.trim() && <button className="link" onClick={save}>Add</button>}
    {ask && <label className="to">{named?.project && !to ? `Goes to ${elsewhere(named, among!, p.state.tabs)}` : <>In <select aria-label="Project" value={to?.name} onChange={e => { const t = among!.find(t => t.name === e.target.value)!; localStorage[`add to ${t.group}`] = t.name; setPicked(t); box.current?.focus() }}>{among!.map(t => <option key={t.name}>{t.name}</option>)}</select></>}</label>}</div>
}
