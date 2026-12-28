import { format } from 'date-fns'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { daysFrom, lightest } from '../lib/busy'
import { at, isDate } from '../lib/dates'
import { checkModel, resolve, splitRough } from '../lib/parse'
import { AREAS, type Area, type Draft } from '../lib/types'
import { usePlanner } from '../store'
import { Fill, freeWords } from './Bits'
import { DayButton, DueButton, LengthSelect, TimeField } from './When'

/** Plans go in as plain words. The Mac's own model sorts them and code works out the dates. */
export function Composer() {
  const p = usePlanner(), box = useRef<HTMLTextAreaElement>(null), add = useRef<HTMLButtonElement>(null), turn = useRef(0)
  const [text, setText] = useState(() => sessionStorage.plans ?? ''), [drafts, setDrafts] = useState<Draft[] | null>(null), [wait, setWait] = useState(false), [note, setNote] = useState('')

  const build = (parts: { words: string; area: string; minutes: number }[]) => {
    const extra = new Map<string, number>() // days fill up as this batch is placed
    return parts.flatMap(i => resolve(i.words, new Date(), p.state.names, i)).map(d => {
      if (d.due && !d.day) { d.day = lightest(p.today, d.due, day => p.info(day).open - (extra.get(day) ?? 0), d.minutes ?? 30); d.picked = true }
      if (d.day) extra.set(d.day, (extra.get(d.day) ?? 0) + (d.minutes ?? 30))
      return d
    })
  }
  const clear = () => { turn.current++; setDrafts(null); setWait(false); setNote('') }
  const sort = async () => {
    const t = text.trim()
    if (!t) return
    const mine = ++turn.current
    setDrafts(build(splitRough(t).map(words => ({ words, area: '', minutes: 0 })))); setWait(true); setNote('')
    try {
      const r = await p.sort(t)
      if (mine !== turn.current) return
      if (r.by === 'model') setDrafts(build(checkModel(t, r.items))); else setNote('Apple’s model didn’t answer, so these were sorted by simple rules. Check them before you add them.')
    } catch (e) { if (mine === turn.current) setNote((e as Error).message) } finally { if (mine === turn.current) { setWait(false); setTimeout(() => add.current?.focus(), 30) } }
  }
  const save = async () => {
    if (!drafts?.length) return
    turn.current++
    const n = drafts.length, ok = await p.change(drafts.map(({ picked: _, ...fields }) => ({ op: 'create', fields })), n === 1 ? `Added “${drafts[0].title}”` : `Added ${n} tasks`)
    if (ok) { clear(); setText(''); box.current?.focus() }
  }
  const set = (i: number, c: Partial<Draft>) => { turn.current++; setWait(false); setDrafts(d => d!.map((x, n) => (n === i ? { ...x, ...c } : x))) }

  useEffect(() => { sessionStorage.plans = text }, [text])
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && drafts) { clear(); box.current?.focus() }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (drafts && !wait) save(); else if (!drafts) sort() }
  }
  const load = (day: string) => (drafts ?? []).filter(d => d.day === day).length
  return (
    <div className="page split writing" onKeyDown={keys}>
      <section className="list">
        <div className="day-head"><h1>Write your plans</h1></div>
        <p className="lead">Put down everything on your mind, in any order. This Mac sorts it into tasks with days, times and areas, and you check them before they’re added.</p>
        <textarea ref={box} className="write" autoFocus rows={6} value={text} aria-label="Your plans" placeholder={'math homework due Friday, about 2 hours\ncall mom tomorrow at 6\ngym every Monday and Wednesday at 5pm\nfinish my resume sometime this week'} onChange={e => { setText(e.target.value); if (drafts) clear() }} />
        {!drafts && <button className="btn full" disabled={!text.trim()} onClick={sort}>Sort my plans <kbd>⌘</kbd><kbd>↵</kbd></button>}
        {drafts && <div className="sorted" data-wait={wait || undefined}>
          <h2 role="status">{wait ? 'Sorting on this Mac. You can add these now, or wait a few seconds for a better sort.' : note || (drafts.length ? 'Check these, then add them.' : 'Nothing left to add.')}</h2>
          <ul>{drafts.map((d, i) => (
            <li key={i}>
              <div className="draft-top"><input className="title-input" aria-label="Name" value={d.title} onChange={e => set(i, { title: e.target.value })} />
                <button className="sq" aria-label={`Leave out ${d.title}`} onClick={() => { turn.current++; setWait(false); setDrafts(drafts.filter((_, n) => n !== i)) }}><X size={14} /></button></div>
              <div className="draft-facts">
                <label className="area-pick" data-area={d.area}><i>#</i><select aria-label="Area" value={d.area} onChange={e => set(i, { area: e.target.value as Area, project: '' })}>{AREAS.map(a => <option key={a}>{a}</option>)}</select></label>
                <DayButton value={d.day} onChange={day => set(i, { day, picked: false, ...(isDate(day) ? {} : { time: '' }) })} />
                <TimeField value={d.time} onChange={time => set(i, { time, ...(time && !isDate(d.day) ? { day: p.today } : {}) })} />
                <LengthSelect value={d.minutes} onChange={minutes => set(i, { minutes })} />
                <DueButton value={d.due} onChange={due => set(i, { due })} />
              </div>
              {(d.project || d.repeat || d.notes || d.picked) && <p>{[d.project, d.repeat && { Daily: 'Every day', Weekdays: 'Every weekday', Weekly: 'Every week', Monthly: 'Every month' }[d.repeat], d.notes, d.picked && 'Put on your most open day before it’s due'].filter(Boolean).join('. ')}</p>}
            </li>))}
          </ul>
          <button ref={add} className="btn full" disabled={!drafts.length || drafts.some(d => !d.title.trim())} onClick={save}>{drafts.length === 1 ? 'Add this task' : `Add ${drafts.length} tasks`} <kbd>⌘</kbd><kbd>↵</kbd></button>
        </div>}
      </section>
      <aside className="panel">
        <h2>Your next seven days</h2>
        <ul className="ahead">{daysFrom(p.today, 7).map(d => { const info = p.info(d), n = load(d); return <li key={d} data-new={n > 0 || undefined}><button onClick={() => { p.go('week', d) }}><b>{d === p.today ? 'Today' : format(at(d), 'EEEE')}</b><span data-over={info.over > 0 || undefined}>{n > 0 && <em>+{n}</em>}{freeWords(info)}</span></button><Fill info={info} /></li> })}</ul>
      </aside>
    </div>
  )
}
