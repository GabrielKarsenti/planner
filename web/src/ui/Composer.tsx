import * as Dialog from '@radix-ui/react-dialog'
import { format } from 'date-fns'
import { ArrowLeft, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AHEAD, daysFrom, soonest } from '../lib/busy'
import { hueOf } from '../lib/color'
import { change, edits, fill, fromItem, NOTHING, placeOf, type Pick, type Row } from '../lib/compose'
import { at, dayLabel, dueLabel, isDate } from '../lib/dates'
import { checkModel, land, resolve, splitRough } from '../lib/parse'
import { AREAS, EVERY, shortName, type Area, type Op } from '../lib/types'
import { usePlanner } from '../store'
import { Fill, freeWords } from './Bits'
import { DayButton, DueButton, LengthSelect, TimeField } from './When'

/** Opens over any page. Plans written on a class or project tab go there. */
export function WritePlans() {
  const p = usePlanner()
  return (
    <Dialog.Root open={p.writing} onOpenChange={p.setWriting}>
      <Dialog.Portal><Dialog.Overlay className="veil" /><Dialog.Content className="sheet wide" aria-describedby={undefined} onEscapeKeyDown={e => { if (document.querySelector('.writing .sorted')) e.preventDefault() }}><Composer /></Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  )
}

/** Any class, project or area, in one list. */
function PlaceSelect({ value, blank, onChange }: { value: string; blank?: string; onChange: (v: string) => void }) {
  const { names, tabs } = usePlanner().state, [area, project] = value.split('|'), groups = [['Classes', names.courses.filter(c => !names.past?.includes(c))], ['Projects', names.projects], ['Lifestyle', names.lifestyle ?? []]] as const
  const known = AREAS.some(a => value === `${a}|`) || groups.some(([a, l]) => l.some(n => value === `${a}|${n}`))
  return (
    <label className="area-pick" data-p={value ? hueOf({ area: area as Area, project: project ?? '' }, tabs) : undefined}><i>#</i><select aria-label="Class or project" value={value} onChange={e => onChange(e.target.value)}>
      {(blank || !value) && <option value="">{blank ?? 'Mixed'}</option>}
      {value && !known && <option value={value}>{value.split('|')[1]}</option>}
      <optgroup label="General">{AREAS.map(a => <option key={a} value={`${a}|`}>{a}</option>)}</optgroup>
      {groups.map(([a, l]) => l.length > 0 && <optgroup key={a} label={a}>{l.map(n => <option key={n} value={`${a}|${n}`}>{n}</option>)}</optgroup>)}
    </select></label>
  )
}

/** Write new plans, pick tasks you already have, or both. Then check them and add them. */
function Composer() {
  const p = usePlanner(), here = p.here, box = useRef<HTMLTextAreaElement>(null), add = useRef<HTMLButtonElement>(null), turn = useRef(0)
  const [text, setText] = useState(() => p.spoken?.text ?? sessionStorage.plans ?? ''), [pick, setPick] = useState<Pick>(NOTHING), [had, setHad] = useState<string[]>([]), [find, setFind] = useState('')
  const [rows, setRows] = useState<Row[] | null>(() => p.spoken?.rows ?? null), [on, setOn] = useState<number[]>([]), [wait, setWait] = useState(false), [note, setNote] = useState('')
  const place = pick.place ?? (here ? placeOf(here) : '')

  const yours = p.live.filter(i => i.status !== 'Done' && !i.time && !i.repeat).sort((a, b) => +(b.tab === here?.name) - +(a.tab === here?.name) || (a.due || '9').localeCompare(b.due || '9'))
  const shown = yours.filter(i => `${shortName(i)} ${i.title} ${i.project}`.toLowerCase().includes(find.trim().toLowerCase())), ticked = yours.filter(i => had.includes(i.id))

  const build = (parts: { words: string; area: string; minutes: number }[]): Row[] => {
    const extra = new Map<string, number>() // days fill up as this batch is placed
    const fresh = parts.flatMap(i => resolve(i.words, new Date(), p.state.names, { ...i, minutes: pick.minutes ?? i.minutes }).map(d => land(d, i.words, p.state.names, pick.place === undefined ? here : undefined)))
    return fill([...ticked.map(fromItem), ...fresh], pick, p.today, (due, minutes) => {
      const day = due && due <= p.today ? p.today : soonest(p.today, due, d => p.info(d).open - (extra.get(d) ?? 0), minutes)
      extra.set(day, (extra.get(day) ?? 0) + minutes)
      return day
    })
  }
  const back = () => { turn.current++; setRows(null); setOn([]); setWait(false); setNote(''); setTimeout(() => box.current?.focus(), 30) }
  const sort = async () => {
    const t = text.trim()
    if (!t && !ticked.length) return
    const mine = ++turn.current
    setRows(build(splitRough(t).map(words => ({ words, area: '', minutes: 0 })))); setOn([]); setNote('')
    if (!t) return void setTimeout(() => add.current?.focus(), 30)
    setWait(true)
    try {
      const r = await p.sort(t)
      if (mine !== turn.current) return
      if (r.by === 'model') setRows(build(checkModel(t, r.items))); else setNote('Apple’s model didn’t answer, so these were sorted by simple rules. Check them before you add them.')
    } catch (e) { if (mine === turn.current) setNote((e as Error).message) } finally { if (mine === turn.current) { setWait(false); setTimeout(() => add.current?.focus(), 30) } }
  }
  const save = async () => {
    if (!rows?.length || rows.some(r => !r.title.trim())) return
    turn.current++; setWait(false)
    const ops = rows.flatMap((r): Op[] => {
      if (r.item) { const c = edits(r); return c ? [{ op: 'update', id: r.item.id, changes: c }] : [] }
      const { picked: _, item: __, ...fields } = r
      return [{ op: 'create', fields }]
    })
    const n = rows.length, one = rows[0], verb = rows.some(r => r.item) ? 'Planned' : 'Added'
    if (!ops.length || await p.change(ops, n === 1 ? `${verb} “${one.item ? shortName(one.item) : one.title}”` : `${verb} ${n} tasks`)) { back(); setText(''); sessionStorage.plans = ''; p.setWriting(false) }
  }
  // while checking, a pick changes the ticked rows, or all of them when none is ticked
  const touch = (f: (r: Row[]) => Row[]) => { turn.current++; setWait(false); setRows(r => r && f(r)) }
  const hit = (n: number) => !on.length || on.includes(n), set = (i: number, c: Partial<Pick>) => touch(r => change(r, n => n === i, c, p.today))
  const choose = (c: Partial<Pick>) => (rows ? touch(r => change(r, hit, c, p.today)) : setPick(x => ({ ...x, ...c, ...(c.day !== undefined && !c.day && { time: '' }) })))
  const same = <T,>(get: (r: Row) => T, none: T) => { const all = (rows ?? []).filter((_, n) => hit(n)).map(get); return all.length && all.every(v => v === all[0]) ? all[0] : none }
  const now: Pick = rows ? { place: same(placeOf, ''), day: same(r => r.day, ''), time: same(r => r.time, ''), minutes: same(r => r.minutes, null), due: same(r => r.due, '') } : { ...pick, place }

  useEffect(() => { p.setSpoken(null) }, []) // they are in this window now
  useEffect(() => { sessionStorage.plans = text }, [text])
  const keys = (e: React.KeyboardEvent) => {
    if (!e.currentTarget.contains(e.target as Node)) return // a day or deadline list handles its own keys
    if (e.key === 'Escape' && rows) { e.stopPropagation(); back() }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (rows) { if (!wait) save() } else sort() }
  }
  const load = (day: string) => (rows ?? []).filter(r => r.day === day && r.item?.day !== day).length
  const pickers = <div className="draft-facts">
    <PlaceSelect value={now.place!} blank={rows ? undefined : 'Sort for me'} onChange={place => choose({ place })} />
    <DayButton value={now.day} onChange={day => choose({ day })} />
    <TimeField value={now.time} onChange={time => choose({ time })} />
    <LengthSelect value={now.minutes} onChange={minutes => choose({ minutes })} />
    <DueButton value={now.due} onChange={due => choose({ due })} />
  </div>
  const count = splitRough(text).length + ticked.length

  return (
    <div className="page split writing" onKeyDown={keys}>
      <section className="list">
        <div className="day-head">{rows && <button className="sq" aria-label="Back to writing" onClick={back}><ArrowLeft size={16} /></button>}<Dialog.Title>{rows ? 'Check your plans' : here ? `Write plans for ${here.name}` : 'Write your plans'}</Dialog.Title><Dialog.Close className="sq" aria-label="Close"><X size={18} /></Dialog.Close></div>
        {!rows ? <>
          <textarea ref={box} className="write" autoFocus rows={4} value={text} aria-label="Your plans" placeholder={here ? 'finish the draft Friday, about 2 hours\nask for feedback tomorrow at 4' : 'math homework due Friday, about 2 hours\ncall mom tomorrow at 6\nfinish my resume sometime this week'} onChange={e => setText(e.target.value)} />
          <h2>Choose for all of these</h2>
          {pickers}
          <p className="hush">A day or time you write in a plan is used instead.</p>
          {yours.length > 0 && <>
            <div className="yours-head"><h2>Or pick tasks you already have</h2><label className="search"><Search size={14} /><input aria-label="Find a task" placeholder="Find a task" value={find} onChange={e => setFind(e.target.value)} /></label></div>
            <ul className="yours">{shown.map(i => <li key={i.id}><label><input type="checkbox" checked={had.includes(i.id)} onChange={() => setHad(h => (h.includes(i.id) ? h.filter(x => x !== i.id) : [...h, i.id]))} /><span>{shortName(i)}</span><small>{[i.project || i.area, i.due ? dueLabel(i.due, p.today) : i.day && dayLabel(i.day, p.today)].filter(Boolean).join(', ')}</small></label></li>)}{!shown.length && <li className="hush">No task matches “{find.trim()}”.</li>}</ul>
          </>}
          <button className="btn full" disabled={!count} onClick={sort}>{count > 1 ? `Check these ${count} plans` : 'Check this plan'} <kbd>⌘</kbd><kbd>↵</kbd></button>
        </> : <div className="sorted" data-wait={wait || undefined}>
          <p className="lead" role="status">{wait ? 'Sorting on this Mac. You can add these now, or wait a few seconds for a better sort.' : note || (rows.length ? 'Fix anything that looks wrong, then add them.' : 'Nothing left to add.')}</p>
          {rows.length > 1 && <div className="bulk"><h2>{on.length ? `Change the ${on.length} selected` : `Change all ${rows.length}, or select some below`}</h2>{pickers}</div>}
          <ul>{rows.map((d, i) => (
            <li key={i} data-on={on.includes(i) || undefined}>
              <div className="draft-top">{rows.length > 1 && <input type="checkbox" aria-label={`Select ${d.title}`} checked={on.includes(i)} onChange={() => setOn(o => (o.includes(i) ? o.filter(n => n !== i) : [...o, i]))} />}
                {d.item ? <b className="title-input">{shortName(d.item)}</b> : <input className="title-input" aria-label="Name" value={d.title} onChange={e => touch(r => r.map((x, n) => (n === i ? { ...x, title: e.target.value } : x)))} />}
                <button className="sq" aria-label={`Leave out ${d.title}`} onClick={() => { touch(r => r.filter((_, n) => n !== i)); setOn(o => o.filter(n => n !== i).map(n => (n > i ? n - 1 : n))) }}><X size={14} /></button></div>
              <div className="draft-facts">
                {!d.item && <PlaceSelect value={placeOf(d)} onChange={place => set(i, { place })} />}
                <DayButton value={d.day} onChange={day => set(i, { day })} />
                <TimeField value={d.time} onChange={time => set(i, { time })} />
                <LengthSelect value={d.minutes} onChange={minutes => set(i, { minutes })} />
                <DueButton value={d.due} onChange={due => set(i, { due })} />
              </div>
              {d.due && isDate(d.day) && d.day > d.due && <p data-late>This day is after the deadline.</p>}
              {(d.item || d.repeat || d.notes || d.picked) && <p>{[d.item && `Already in ${d.project || d.area}`, d.repeat && EVERY[d.repeat], d.notes, d.picked && (d.day ? 'Put on your most open day soon' : 'No room in the next three days, so it waits in To do soon')].filter(Boolean).join('. ')}{d.fresh && <> <button className="link" onClick={() => touch(r => r.map((x, n) => (n === i && x.fresh ? { ...x, ...x.fresh, item: undefined, fresh: undefined } : x)))}>Make it a new task</button></>}</p>}
            </li>))}
          </ul>
          <button ref={add} className="btn full" disabled={!rows.length || rows.some(d => !d.title.trim())} onClick={save}>{rows.some(r => r.item) ? 'Plan' : 'Add'} {rows.length === 1 ? 'this task' : `${rows.length} tasks`} <kbd>⌘</kbd><kbd>↵</kbd></button>
        </div>}
      </section>
      <aside className="panel">
        <h2>Pick a day</h2>
        <ul className="ahead">{daysFrom(p.today, AHEAD + 1).map(d => { const info = p.info(d), n = load(d); return <li key={d}><button aria-pressed={now.day === d} onClick={() => choose({ day: now.day === d && !rows ? '' : d })}><span className="ahead-top"><b>{d === p.today ? 'Today' : format(at(d), 'EEEE')}</b><span data-over={info.over > 0 || undefined}>{n > 0 && <em>+{n}</em>}{freeWords(info)}</span></span><Fill info={info} /></button></li> })}</ul>
      </aside>
    </div>
  )
}
