import * as Dialog from '@radix-ui/react-dialog'
import { CalendarCheck, FileText, MessageCircle, NotebookText, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { suggest, waits } from '../lib/busy'
import { hueOf } from '../lib/color'
import { clock, dayLabel, fromMin, isDate } from '../lib/dates'
import { lastPick, pageTabs, settle } from '../lib/home'
import { AREAS, EVERY, shortName, topic, type Area, type Item, type Repeat } from '../lib/types'
import { GROUP, usePlanner } from '../store'
import { Channel } from './Row'
import { SendOff } from './Send'
import { TookField } from './Took'
import { DayButton, DoneButton, DueButton, LengthSelect, TimeField } from './When'

const BLANK = { title: '', area: 'Personal' as Area, project: '', day: '', time: '', minutes: null as number | null, due: '', repeat: '' as Repeat, notes: '', status: 'To do', next: '', chat: '', took: null as number | null, done: '', ended: '', accepted: '' as Item['accepted'] }
type Form = typeof BLANK

/** A new task starts in the section that's open: the project picked on a page, or the page's general one. */
function here({ view, tab, state, items }: ReturnType<typeof usePlanner>) {
  if (view === 'week') return {}
  const tabs = pageTabs(GROUP[view], state, items), t = tabs.length === 1 ? tabs[0] : tabs.find(t => t.name === tab), { area, project } = t ?? settle({ area: 'Personal', project: '' }, tabs, lastPick(tabs))
  return { area, project }
}

export function EditSheet() {
  const p = usePlanner(), e = p.editing && !('event' in p.editing) ? p.editing : null, item = e && 'item' in e ? e.item : null
  return (
    <Dialog.Root open={!!e} onOpenChange={o => !o && p.edit(null)}>
      <Dialog.Portal><Dialog.Overlay className="veil" /><Dialog.Content className="sheet" aria-describedby={undefined} tabIndex={-1} onOpenAutoFocus={ev => { if (!(ev.currentTarget as HTMLElement).contains(document.activeElement)) { ev.preventDefault(); (ev.currentTarget as HTMLElement).focus() } }}>{e && <Sheet key={item?.id ?? 'new'} item={item} first={{ ...BLANK, ...('fresh' in e ? { ...here(p), ...e.fresh } : e.item) } as Form} />}</Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  )
}

function Sheet({ item, first }: { item: Item | null; first: Form }) {
  const p = usePlanner(), [start] = useState(first), [f, setF] = useState(first), [mine, setMine] = useState(false), open = item?.kind === 'open'
  const same = !!item && item.area === f.area && item.project === f.project, hue = hueOf({ area: f.area, project: f.project, tab: same ? item.tab : undefined }, p.state.tabs)
  const set = (c: Partial<Form>) => setF(x => ({ ...x, ...c })), keys = (open ? ['status', 'next', 'day', 'time', 'minutes', 'due', 'chat', 'took', 'done', 'ended', 'accepted'] : ['title', 'status', 'area', 'project', 'day', 'time', 'minutes', 'due', 'repeat', 'notes', 'chat', 'took', 'done', 'ended', 'accepted']) as (keyof Form)[]
  const changes = Object.fromEntries(keys.filter(k => f[k] !== start[k] || (k === 'took' && mine && item?.tookGuess)).map(k => [k, f[k]])), dirty = Object.keys(changes).length > 0
  const save = async () => {
    if (!f.title.trim()) return
    if (item && !dirty) return p.edit(null)
    if (await keep()) p.edit(null)
  }
  const keep = (also: Partial<Form> = {}, said = `${item ? 'Saved' : 'Added'} “${f.title}”${!item || 'day' in changes || 'time' in changes ? waits(f, p.today) : ''}`) => p.change([item ? { op: 'update', id: item.id, changes: { ...changes, ...also }, ...('notes' in changes ? { notesWere: start.notes } : {}) } : { op: 'create', fields: { ...Object.fromEntries(keys.map(k => [k, f[k]])), ...also } }], said)
  const on = !!f.accepted && isDate(f.day) && !!f.time
  /** When it would go on the calendar: the day and time picked here, or the free time the planner finds for it. */
  const slot = useMemo(() => {
    if (on || f.status === 'Done' || f.status === 'Tentative') return null
    if (isDate(f.day) && f.time && (f.repeat || f.day >= p.today)) return { day: f.day, time: f.time }
    const id = item?.id ?? 'new', me = { ...(item ?? { id, kind: 'plan' }), ...f, id, status: 'To do', time: '', day: isDate(f.day) ? f.day : isDate(f.due) ? '' : p.today } as Item
    const h = [...suggest([...p.items.filter(i => i.id !== id), me], p.events, p.state.settings, p.today, p.now, 60).on.values()].flat().find(h => h.item === me && !h.again)
    return h ? { day: h.day, time: fromMin(h.from) } : null
  }, [on, f, item, p.items, p.events, p.state.settings, p.today, p.now])
  const says = (s: { day: string; time: string }) => `${dayLabel(s.day, p.today)} at ${clock(s.time)}`
  const accept = async () => {
    if (!slot || !f.title.trim()) return
    // a repeating plan keeps its own day, so its rounds don't drift
    if (await keep({ ...(f.repeat && isDate(f.day) ? {} : { day: slot.day }), time: slot.time, accepted: 'yes', ...(f.status === 'Later' && { status: open ? 'Needs me' : 'To do' }) }, `“${item ? shortName({ ...item, ...f }) : f.title}” is on your calendar`)) p.edit(null)
  }
  /** What's typed here is saved first, so it goes along. A new name gives the note a new id. */
  const send = async (to: 'claude' | 'swoop') => {
    const id = dirty ? (await keep())?.[0] : item!.id
    if (id && await p.send(id, to)) p.edit(null)
  }
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); save() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) })
  const places = f.area === 'Classes' ? p.state.names.courses.filter(c => !p.state.names.past?.includes(c)) : f.area === 'Projects' ? p.state.names.projects : f.area === 'Lifestyle' ? p.state.names.lifestyle ?? [] : []
  return (
    <form data-p={hue} onSubmit={e => { e.preventDefault(); save() }}>
      <header><Dialog.Title className="sr">{item ? (open ? 'Open Work' : 'Edit task') : 'New task'}</Dialog.Title>{open ? <Channel item={{ area: f.area, project: f.project, tab: same ? item?.tab : undefined }} /> : <label className="area-pick" data-p={hue}><i>#</i><select aria-label="Area" value={f.area} onChange={e => set({ area: e.target.value as Area, project: '' })}>{AREAS.map(a => <option key={a}>{a}</option>)}</select></label>}
        {!open && places.length > 0 && <label className="area-pick"><select aria-label={f.area === 'Classes' ? 'Class' : 'Project'} value={f.project} onChange={e => set({ project: e.target.value })}><option value="">{f.area === 'Classes' ? 'No class' : 'No project'}</option>{[...new Set([...places, f.project].filter(Boolean))].map(n => <option key={n}>{n}</option>)}</select></label>}
        <Dialog.Close className="sq" aria-label="Close"><X size={18} /></Dialog.Close></header>
      <div className="sheet-body">
        {open ? <h2 className="big-title">{topic(f)}</h2> : <textarea className="big-title" aria-label="Name" placeholder="What needs doing?" rows={1} autoFocus={!item} value={f.title} onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />}
        <fieldset className="choice"><legend>Status</legend><div>{[open ? 'Needs me' : 'To do', 'In progress', 'Later', 'Tentative', 'Done'].map(s => <label key={s}><input type="radio" name="status" checked={f.status === s} onChange={() => set({ status: s, ...(s === 'Done' && start.status !== 'Done' ? { ended: fromMin(p.now) } : s !== 'Done' ? { ended: '' } : {}) })} /><span>{s}</span></label>)}</div></fieldset>
        {open && <label className="line"><span>What to do</span><textarea rows={3} value={f.next} onChange={e => set({ next: e.target.value })} /></label>}
        {!open && f.next && <p className="asked">{f.next}</p>}
        {item && start.status !== 'Done' && f.status !== 'Done' && <SendOff id={item.id} ready={!!f.title.trim()} onSend={send} />}
        <div className="facts">
        <div className="line"><span>Day</span><DayButton value={f.day} onChange={day => set({ day, ...(isDate(day) ? {} : { time: '' }) })} /></div>
        <label className="line"><span>Time</span><TimeField value={f.time} onChange={time => set({ time, ...(time && !isDate(f.day) ? { day: p.today } : {}) })} /></label>
        {(f.status !== 'Done' || !!f.minutes) && <label className="line"><span>{item?.guessed && f.minutes === start.minutes ? 'Length (estimated)' : 'Length'}</span><LengthSelect value={f.minutes} onChange={minutes => set({ minutes })} /></label>}
        {f.status === 'Done' && <><label className="line"><span>{item?.tookGuess && !mine ? 'Time taken (estimated)' : 'Time taken'}</span><TookField value={f.took} onChange={took => { set({ took }); setMine(true) }} /></label>
        <div className="line"><span>Finished</span><DoneButton value={f.done} onChange={done => set({ done })} /></div>
        <label className="line"><span>Ended at</span><TimeField label="Ended at" placeholder="Not set" value={f.ended} onChange={ended => set({ ended })} /></label></>}
        <div className="line"><span>Deadline</span><DueButton value={f.due} onChange={due => set({ due })} /></div>
        {!open && <label className="line"><span>Repeats</span><select value={f.repeat} onChange={e => set({ repeat: e.target.value as Repeat, ...(e.target.value && !isDate(f.day) ? { day: p.today } : {}) })}><option value="">Never</option>{Object.entries(EVERY).map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>}
        </div>
        {f.status !== 'Done' && <p className="on-cal" data-on={on || undefined}><CalendarCheck size={15} />{on ? <><span>On your calendar</span><button type="button" onClick={() => set({ accepted: '' })}>Take it off</button></> : <span>{slot ? `Not on your calendar. ${f.time ? 'It would go on' : 'There’s room'} ${says(slot).replace(/^(Today|Tomorrow)/, x => x.toLowerCase())}.` : 'Not on your calendar. Pick a day and time to accept it.'}</span>}</p>}
        <ChatPick value={f.chat} near={item?.tab || (f.area === 'Classes' ? 'School' : f.project)} onChange={chat => set({ chat })} />
        {(!open || f.notes) && <label className="line tall"><span>Notes</span>{open ? <BodyText text={f.notes} /> : <textarea rows={6} value={f.notes} onChange={e => set({ notes: e.target.value })} />}</label>}
        {item && <p className="links">{p.state.has?.obsidian !== false && <a href={`obsidian://open?path=${encodeURIComponent(item.path)}`}><NotebookText size={15} />Open in Obsidian</a>}{f.chat && <a href={f.chat}><MessageCircle size={15} />Open the chat</a>}{files(item.notes).map(([name, link]) => <button type="button" key={link} title={name} onClick={() => p.openFile(item.id, link)}><FileText size={15} /><span>{name}</span></button>)}</p>}
      </div>
      <footer>{item && !open ? <button type="button" className="btn plain danger" onClick={() => { p.change([{ op: 'delete', id: item.id }], `Deleted “${item.title}”`); p.edit(null) }}><Trash2 size={15} />Delete</button> : <i />}<span className="yes"><button className={on || f.status === 'Done' ? 'btn' : 'btn plain'} disabled={!f.title.trim() || (!!item && !dirty)}>{item ? 'Save changes' : 'Add task'}</button>{!on && f.status !== 'Done' && <button type="button" className="btn" disabled={!slot || !f.title.trim()} title={slot ? `Put it on your calendar for ${says(slot)}` : undefined} onClick={accept}><CalendarCheck size={15} />Accept</button>}</span></footer>
    </form>
  )
}

/** The files on this Mac that a note links. The page can't open them itself, so the planner's server does. */
const files = (text: string) => [...text.matchAll(/\[([^\]]+)\]\((file:\/\/\/[^)\s]+)\)/g)].map(m => [m[1], m[2]] as const)

/** Ties a card to one of the chats in Claude's sidebar. The card's own section comes first. */
function ChatPick({ value, near, onChange }: { value: string; near: string; onChange: (link: string) => void }) {
  const { chats } = usePlanner().state, sections = [...new Set(chats.map(c => c.tab))].sort((a, b) => Number(b === near) - Number(a === near))
  if (!chats.length && !value) return null
  return <label className="line"><span>Claude chat</span><select value={value} onChange={e => onChange(e.target.value)}><option value="">None</option>{value && !chats.some(c => c.link === value) && <option value={value}>Linked chat</option>}
    {sections.map(s => <optgroup key={s} label={s}>{chats.filter(c => c.tab === s).map(c => <option key={c.id} value={c.link}>{c.title}</option>)}</optgroup>)}</select></label>
}

/** An Open Work note's text, with its bold words, links and bullets shown the way Obsidian shows them. */
function BodyText({ text }: { text: string }) {
  const words = (line: string) => line.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\))/).map((w, i) =>
    w.startsWith('**') ? <b key={i}>{w.slice(2, -2)}</b> : w.startsWith('`') ? <code key={i}>{w.slice(1, -1)}</code> : w.startsWith('[[') ? <i key={i}>{w.slice(2, -2).split('|').pop()}</i>
      : /^\[.+\]\((https?|claude|codex|obsidian):/.test(w) ? <a key={i} href={w.slice(w.lastIndexOf('](') + 2, -1)}>{w.slice(1, w.lastIndexOf(']('))}</a> : w)
  return <div className="body-text">{text.trim().split('\n').filter(l => l.trim()).map((l, i) => {
    const bullet = l.match(/^(\s*)([-*]|\d+\.)\s+(.*)/), head = l.match(/^#+\s+(.*)/)
    return bullet ? <p key={i} className="bullet" style={{ marginLeft: bullet[1].length * 6 }}><span>{/\d/.test(bullet[2]) ? bullet[2] : '•'}</span><span>{words(bullet[3])}</span></p> : <p key={i}>{head ? <b>{head[1]}</b> : words(l)}</p>
  })}</div>
}
