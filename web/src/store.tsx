import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { cardsIn, columnOf, placeBetween, statusFor, type Column } from './lib/board'
import { dayInfo, late, readEvents, type DayInfo } from './lib/busy'
import { dayLabel, iso, isDate, short } from './lib/dates'
import { chatPlace } from './lib/chats'
import { type Chat, type Draft, type Ev, type Item, type Op, shortName, type State } from './lib/types'
import { HowLong } from './ui/Took'

export type View = 'week' | 'assignments' | 'software' | 'engineering' | 'other' | 'write'
export type Mode = 'board' | 'calendar'
const VIEWS: View[] = ['week', 'assignments', 'software', 'engineering', 'other', 'write']
const viewNow = (): View => { const h = location.hash.slice(1) as View; return VIEWS.includes(h) ? h : 'week' }
export type Editing = { item: Item } | { fresh: Partial<Draft> } | null

async function api<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } catch { throw new Error('The planner isn’t running. Double-click Start Planner to open it again.') }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error ?? 'That didn’t save. Try again.')
  return j
}

function usePlannerState() {
  const [state, setState] = useState<State | null>(null)
  const [lost, setLost] = useState('')
  const [view, setView] = useState<View>(viewNow)
  const [modes, setModes] = useState<Record<string, Mode>>(() => ({ ...Object.fromEntries(VIEWS.map(v => [v, localStorage[`${v}As`] ?? 'board'])), week: 'calendar' }))
  const [tabs, setTabs] = useState<Record<string, string>>(() => Object.fromEntries(VIEWS.map(v => [v, localStorage[`${v}Tab`] ?? ''])))
  const [day, setDay] = useState(() => iso(new Date()))
  const [editing, setEditing] = useState<Editing>(null)
  const [clockNow, setNow] = useState(() => new Date())
  const busy = useRef(0)
  const today = iso(clockNow), now = clockNow.getHours() * 60 + clockNow.getMinutes()

  const load = useCallback(async () => {
    if (busy.current) return
    try { const s = await api<State>('/api/state'); if (!busy.current) { setState(old => (JSON.stringify(old) === JSON.stringify(s) ? old : s)); setLost('') } } catch (e) { setLost((e as Error).message) }
  }, [])
  useEffect(() => {
    load()
    const quick = setInterval(() => { if (!document.hidden) load(); setNow(new Date()) }, 15000)
    const back = () => { load(); setNow(new Date()) }
    addEventListener('focus', back)
    return () => { clearInterval(quick); removeEventListener('focus', back) }
  }, [load])
  useEffect(() => { const back = () => setView(viewNow()); addEventListener('popstate', back); return () => removeEventListener('popstate', back) }, [])
  const go = useCallback((v: View, d?: string) => { if (location.hash !== `#${v}`) history.pushState(null, '', `#${v}`); setView(v); if (d) setDay(d); document.querySelector('.page')?.scrollTo({ top: 0 }) }, [])

  const setMode = useCallback((v: View, m: Mode) => { localStorage[`${v}As`] = m; setModes(old => ({ ...old, [v]: m })) }, [])
  /** Picks a class or project on a page. The page remembers it. */
  const setTab = useCallback((v: View, n: string) => { localStorage[`${v}Tab`] = n; setTabs(old => ({ ...old, [v]: n })) }, [])
  // While Canvas or Gradescope is being read, look often enough that new work shows up right away.
  const reading = !!state && Object.values(state.school).some(s => s.doing)
  useEffect(() => { if (!reading) return; const t = setInterval(load, 1500); return () => clearInterval(t) }, [reading, load])
  const school = useCallback(async (site: 'canvas' | 'gradescope', what: 'sign in' | 'check' | 'stop') => { try { await api('/api/school', { site, do: what }); await load() } catch (e) { toast.error((e as Error).message) } }, [load])

  /** Shows the change at once, saves it to the notes, then reads the notes back. */
  const change = useCallback(async (ops: Op[], said: string, ask?: Item): Promise<string[] | null> => {
    busy.current++
    setState(s => s && { ...s, items: s.items.flatMap(i => {
      const op = ops.find(o => 'id' in o && o.id === i.id)
      if (!op) return [i]
      if (op.op === 'delete') return []
      if (op.op === 'finish') return [i.repeat ? i : { ...i, status: 'Done', done: iso(new Date()) }]
      return op.op === 'update' ? [{ ...i, ...op.changes, ...('minutes' in op.changes ? { guessed: false } : {}), ...('took' in op.changes ? { tookGuess: false } : {}), ...(op.changes.status === 'Done' && !op.changes.done ? { done: iso(new Date()) } : {}) } as Item] : [i]
    }) })
    try {
      const r = await api<{ undo: string; ids: string[] }>('/api/change', { ops })
      const took = (minutes: number) => change([{ op: 'update', id: r.ids[0], changes: { took: minutes } }], `“${shortName(ask!)}” took ${short(minutes)}`)
      toast(said, { id: 'said', duration: ask ? 15000 : 6000, description: ask && <HowLong plan={ask.minutes ?? 60} onPick={took} />, action: { label: 'Undo', onClick: () => api('/api/undo', { token: r.undo }).then(load, e => toast.error(e.message)) } })
      return r.ids
    } catch (e) { toast.error((e as Error).message); return null } finally { busy.current--; load() }
  }, [load])

  const derived = useMemo(() => {
    if (!state) return null
    const events = readEvents(state), cache = new Map<string, DayInfo>()
    return { events, info: (d: string) => { if (!cache.has(d)) cache.set(d, dayInfo(d, state.items, events, state.settings, d === today ? now : undefined)); return cache.get(d)! } }
  }, [state, today, now])

  const finish = useCallback((i: Item) => change([{ op: 'finish', id: i.id }], i.repeat ? `Done. “${shortName(i)}” moved to its next day` : `Finished “${shortName(i)}”`, i.repeat || i.took ? undefined : i), [change])
  const move = useCallback((i: Item, to: string, time?: string) => {
    const changes: Record<string, unknown> = {}
    if (to !== i.day) changes.day = to
    if (time !== undefined && time !== i.time) changes.time = time
    if (!isDate(to) && i.time) changes.time = ''
    if (!Object.keys(changes).length) return
    const when = to ? dayLabel(to, iso(new Date())) : ''
    change([{ op: 'update', id: i.id, changes }], when ? `Moved “${shortName(i)}” to ${/^(Today|Tomorrow|Yesterday|This week)$/.test(when) ? when.toLowerCase() : when}` : `“${shortName(i)}” has no day now`)
  }, [change])
  /** Puts a card between two others on a board, changing its status if the column is new. */
  const place = useCallback((i: Item, to: Column, before?: string, after?: string) => {
    const s = state!, moved = columnOf(i) !== to
    if (to !== 'Done') {
      const ids = placeBetween(cardsIn(s.items, to, s.order).map(x => x.id), i.id, before, after)
      busy.current++
      setState(o => o && { ...o, order: { ...o.order, [to]: ids } })
      api('/api/order', { column: to, ids }).catch(e => toast.error((e as Error).message)).finally(() => { busy.current--; if (!moved) load() })
    }
    if (!moved) return
    if (to === 'Done') finish(i)
    else change([{ op: 'update', id: i.id, changes: { status: statusFor(i, to) } }], `Moved “${shortName(i)}” to ${to}`)
  }, [state, change, finish, load])
  /** Makes a card from a Claude chat, in a column or at a time on the calendar. The card keeps the link. */
  const adopt = useCallback(async (c: Chat, at: { status?: Column; day?: string; time?: string }, before?: string, after?: string) => {
    const s = state!, ids = await change([{ op: 'create', fields: { title: c.title, chat: c.link, ...chatPlace(c, s), ...at } }], `Added “${c.title}”`), to = at.status
    if (!ids?.[0] || !to || to === 'Done' || (!before && !after)) return
    try { await api('/api/order', { column: to, ids: placeBetween(cardsIn(s.items, to, s.order).map(i => i.id), ids[0], before, after) }); load() } catch (e) { toast.error((e as Error).message) }
  }, [state, change, load])
  const saveSettings = useCallback(async (b: unknown) => { try { await api('/api/settings', b); await load() } catch (e) { toast.error((e as Error).message) } }, [load])
  const sort = useCallback((text: string) => api<{ by: 'model' | 'rules'; items: { words: string; area: string; minutes: number }[] }>('/api/sort', { text }), [])

  if (!state || !derived) return { ready: false as const, lost, load }
  return { ready: true as const, lost, load, state, events: derived.events, info: derived.info, view, go, mode: modes[view], setMode, tab: tabs[view], setTab, school, place, adopt, day, setDay, today, now, editing, edit: setEditing, change, finish, move, saveSettings, sort, items: state.items, live: state.items.filter(i => i.status !== 'Done'), late: state.items.filter(i => late(i, today)) }
}
export type Planner = Extract<ReturnType<typeof usePlannerState>, { ready: true }>
const Ctx = createContext<Planner | null>(null)
export const usePlanner = () => useContext(Ctx)!
export function PlannerProvider({ children }: { children: ReactNode }) {
  const p = usePlannerState()
  if (!p.ready) return <div className="wait">{p.lost ? <><h1>The planner can’t reach your notes</h1><p>{p.lost}</p><button className="btn" onClick={p.load}>Try again</button></> : <p>Opening your notes…</p>}</div>
  return <Ctx value={p}>{children}</Ctx>
}
export type { Ev }
