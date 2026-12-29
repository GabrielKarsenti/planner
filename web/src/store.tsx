import type { Row } from './lib/compose'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { cardsIn, columnOf, placeBetween, statusFor, type Column } from './lib/board'
import { AHEAD, dayInfo, late, readEvents, suggest, type DayInfo, type Hint, type List } from './lib/busy'
import { clock, dayLabel, fromMin, iso, isDate, monthAfter, plus, short, toMin } from './lib/dates'
import { busyWith, MOST, WHO } from './lib/sent'
import { type Area, type Draft, type Ev, type Item, type Op, type Reply, type Round, shortName, type State, type Tab } from './lib/types'
import { HowLong } from './ui/Took'

/** The planner's pages, one for each top folder in Obsidian. */
export type View = 'week' | 'assignments' | 'software' | 'engineering' | 'professional' | 'tutoring' | 'new' | 'lifestyle' | 'other'
export type Mode = 'board' | 'calendar'
/** How much the calendar shows: this many days, or a month. */
export type Span = 2 | 4 | 7 | 'month'
export const SPANS: [Span, string][] = [[2, '2 days'], [4, '4 days'], [7, '7 days'], ['month', 'Month']]
const VIEWS: View[] = ['week', 'assignments', 'software', 'engineering', 'professional', 'tutoring', 'new', 'lifestyle', 'other']
export const GROUP: Record<Exclude<View, 'week'>, Tab['group']> = { assignments: 'school', software: 'software', engineering: 'engineering', professional: 'professional', tutoring: 'tutoring', new: 'new', lifestyle: 'lifestyle', other: 'rest' }
const viewNow = (): View => { const h = location.hash.slice(1) as View; return VIEWS.includes(h) ? h : 'week' }
/** New times are local, such as "2026-12-29T17:00". */
export interface EventChange { title?: string; place?: string; start?: string; end?: string; allDay?: boolean }
export type MenuAt = ({ event: Ev } | { item: Item }) & { x: number; y: number; from?: HTMLElement | null }
export type Editing = { event: Ev; change?: EventChange } | { item: Item } | { fresh: Partial<Draft> } | null

async function api<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } catch { throw new Error('The planner isn’t running. Double-click Start Planner to open it again.') }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error ?? 'That didn’t save. Try again.')
  return j
}

const stamp = (d: Date) => `${iso(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
/** An event's times the way the server takes them. An all-day one ends on its last day. */
export const eventTimes = (e: Pick<Ev, 'start' | 'end' | 'allDay'>) => (e.allDay ? { start: `${iso(e.start)}T00:00`, end: `${iso(new Date(Math.max(+e.start, +e.end - 1000)))}T00:00`, allDay: true } : { start: stamp(e.start), end: stamp(e.end), allDay: false })

/** The class or project that's open, so new plans can go straight there. */
function openTab(view: View, picked: string, s: State): { name: string; area: Area; project: string } | undefined {
  if (view === 'week') return
  if (view === 'assignments') return { name: picked || 'School', area: 'Classes', project: picked }
  const tabs = s.tabs.filter(t => t.group === GROUP[view])
  return tabs.length === 1 ? tabs[0] : tabs.find(t => t.name === picked)
}

function usePlannerState() {
  const [state, setState] = useState<State | null>(null)
  const [lost, setLost] = useState('')
  const [view, setView] = useState<View>(viewNow)
  const [modes, setModes] = useState<Record<string, Mode>>(() => ({ ...Object.fromEntries(VIEWS.map(v => [v, localStorage[`${v}As`] ?? 'board'])), week: 'calendar' }))
  const [tabs, setTabs] = useState<Record<string, string>>(() => Object.fromEntries(VIEWS.map(v => [v, localStorage[`${v}Tab`] ?? ''])))
  const [day, setDay] = useState(() => iso(new Date()))
  const [span, setSpanNow] = useState<Span>(() => SPANS.find(([v]) => String(v) === localStorage.calendarSpan)?.[0] ?? 7)
  const [editing, setEditing] = useState<Editing>(null)
  const [menu, openMenu] = useState<MenuAt | null>(null)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [spoken, setSpoken] = useState<{ rows: Row[]; text: string } | null>(null)
  const [writing, setWriting] = useState(() => location.hash === '#write')
  const [clockNow, setNow] = useState(() => new Date())
  const busy = useRef(0)
  const today = iso(clockNow), now = clockNow.getHours() * 60 + clockNow.getMinutes()

  // A page left open overnight moves on to the new day, unless he's looking at another week.
  const was = useRef(today)
  useEffect(() => { if (was.current !== today) { const old = was.current; was.current = today; setDay(d => (d === old ? today : d)) } }, [today])

  const load = useCallback(async () => {
    if (busy.current) return
    try { const s = await api<State>('/api/state'); if (!busy.current) { setState(old => (JSON.stringify(old) === JSON.stringify(s) ? old : s)); setLost('') } } catch (e) { setLost((e as Error).message) }
  }, [])
  useEffect(() => {
    load()
    const tick = () => setNow(old => (Math.floor(+old / 60000) === Math.floor(Date.now() / 60000) ? old : new Date())) // the page only redraws when the minute changes
    const quick = setInterval(() => { if (!document.hidden) load(); tick() }, 15000)
    const back = () => { load(); tick() }
    addEventListener('focus', back)
    return () => { clearInterval(quick); removeEventListener('focus', back) }
  }, [load])
  useEffect(() => { const back = () => { if (location.hash === '#write') { setWriting(true); history.replaceState(null, '', `#${now_.current}`) } else setView(viewNow()) }; addEventListener('popstate', back); return () => removeEventListener('popstate', back) }, [])
  const now_ = useRef(view); now_.current = view
  const go = useCallback((v: View, d?: string) => { if (location.hash !== `#${v}`) history.pushState(null, '', `#${v}`); setView(v); if (d) setDay(d); document.querySelector('.page')?.scrollTo({ top: 0 }) }, [])

  const setMode = useCallback((v: View, m: Mode) => { localStorage[`${v}As`] = m; setModes(old => ({ ...old, [v]: m })) }, [])
  const setSpan = useCallback((v: Span, d?: string) => { localStorage.calendarSpan = v; setSpanNow(v); if (d) setDay(d) }, [])
  /** One screen of days back or forward. A month opens on today when it's this month, so the days after it start there too. */
  const step = useCallback((n: 1 | -1) => setDay(d => { if (span !== 'month') return plus(d, n * span); const m = monthAfter(d, n); return m.slice(0, 7) === today.slice(0, 7) ? today : m }), [span, today])
  /** Picks a class or project on a page. The page remembers it. */
  const setTab = useCallback((v: View, n: string) => { localStorage[`${v}Tab`] = n; setTabs(old => ({ ...old, [v]: n })) }, [])
  // While Canvas or Gradescope is being read, look often enough that new work shows up right away.
  const reading = !!state && Object.values(state.school).some(s => s.doing)
  useEffect(() => { if (!reading) return; const t = setInterval(load, 1500); return () => clearInterval(t) }, [reading, load])
  // The same while Claude or Swoop is busy with a task.
  const away = !!state && Object.values(state.sent).some(s => s.state === 'working' || s.state === 'asks' || s.state === 'waiting')
  useEffect(() => { if (!away) return; const t = setInterval(() => { if (!document.hidden) load() }, 4000); return () => clearInterval(t) }, [away, load])
  /** Hands a task to Claude or Swoop, or takes it back. */
  const send = useCallback(async (id: string, what: 'claude' | 'swoop' | 'stop'): Promise<boolean> => {
    try {
      const r = await api<{ place?: string }>('/api/send', what === 'stop' ? { do: what, id } : { do: 'send', id, to: what })
      if (what === 'claude') toast('Press Return in Claude to start it', { id: 'said', action: undefined, description: r.place ? `The chat goes in your ${r.place} section.` : undefined })
      if (what === 'swoop') toast('Swoop started on it', { id: 'said', action: undefined, description: undefined })
      return true
    } catch (e) { toast.error((e as Error).message); return false } finally { load() }
  }, [load])
  /** Several tasks in one message. Claude starts a chat for each. */
  const sendAll = useCallback(async (ids: string[]) => {
    try {
      const { sent } = await api<{ sent: number }>('/api/send', { do: 'send all', ids })
      toast(sent > 1 ? `Press Return in Claude to start all ${sent}` : 'Press Return in Claude to start it', { id: 'said', action: undefined, description: sent > 1 ? 'Each one gets its own chat.' : undefined })
      setPicked(null)
    } catch (e) { toast.error((e as Error).message) } finally { load() }
  }, [load])
  const pick = useCallback((i: Item) => {
    if (i.status === 'Done') return
    if (!picked?.includes(i.id)) {
      if (busyWith(state?.sent[i.id])) { toast(`${WHO[state!.sent[i.id].to]} already has “${shortName(i)}”`, { id: 'said', action: undefined, description: undefined }); return }
      if ((picked?.length ?? 0) >= MOST) { toast(`You can send up to ${MOST} at a time`, { id: 'said', action: undefined, description: undefined }); return }
    }
    setPicked(l => (l?.includes(i.id) ? l.filter(x => x !== i.id) : [...(l ?? []), i.id]))
  }, [picked, state])
  /** A click on a task opens it. With ⌘ held, or while picking several, it picks it. */
  const tap = useCallback((i: Item, e: { metaKey: boolean }) => { if ((picked || e.metaKey) && i.status !== 'Done') pick(i); else setEditing({ item: i }) }, [picked, pick])
  /** Right-click, or the menu key, which has no pointer and opens it beside what's focused. */
  const menuFor = useCallback((what: { event: Ev } | { item: Item }) => (e: ReactMouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    const el = e.currentTarget as HTMLElement, r = el.getBoundingClientRect(), at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 12, y: r.top + 12 }
    openMenu({ ...what, ...at, from: el.matches('button') ? el : el.querySelector<HTMLElement>('button:not(.check):not(.keep)') })
  }, [])
  const school = useCallback(async (site: 'canvas' | 'gradescope', what: 'sign in' | 'check' | 'stop') => { try { await api('/api/school', { site, do: what }); await load() } catch (e) { toast.error((e as Error).message) } }, [load])

  /** Shows the change at once, saves it to the notes, then reads the notes back. */
  const change = useCallback(async (ops: Op[], said: string, ask?: (id: string) => ReactNode): Promise<string[] | null> => {
    busy.current++
    setState(s => s && { ...s, items: s.items.flatMap(i => {
      const op = ops.find(o => 'id' in o && o.id === i.id)
      if (!op) return [i]
      if (op.op === 'delete') return []
      if (op.op === 'finish') { const at = { done: op.done ?? iso(new Date()), ended: op.ended ?? '' }; return [i.repeat ? { ...i, log: [{ ...at, took: i.minutes ?? 30 }, ...(i.log ?? [])] } : { ...i, status: 'Done', ...at }] }
      if (op.op === 'session') return [{ ...i, log: i.log?.map(r => (r.done === op.was.done && r.ended === op.was.ended ? { done: op.done ?? r.done, ended: op.ended ?? r.ended, took: op.took ?? r.took } : r)) }]
      return op.op === 'update' ? [{ ...i, ...op.changes, ...('minutes' in op.changes ? { guessed: false } : {}), ...('took' in op.changes ? { tookGuess: false } : {}), ...(op.changes.status === 'Done' && !op.changes.done ? { done: iso(new Date()) } : {}) } as Item] : [i]
    }) })
    try {
      const r = await api<{ undo: string; ids: string[] }>('/api/change', { ops })
      toast(said, { id: 'said', duration: ask ? 15000 : 6000, description: ask?.(r.ids[0]), action: { label: 'Undo', onClick: () => api('/api/undo', { token: r.undo }).then(load, e => toast.error(e.message)) } })
      return r.ids
    } catch (e) { toast.error((e as Error).message); return null } finally { busy.current--; load() }
  }, [load])

  /** Changes an event in the calendar itself. The Mac passes it on to Google. */
  const changeEvent = useCallback(async (ev: Ev, c: EventChange | null, said: string): Promise<boolean> => {
    busy.current++
    setState(s => s && { ...s, calendar: { ...s.calendar, events: s.calendar.events.flatMap(e => (e.id !== ev.id ? [e] : c ? [{ ...e, ...c, ...(c.start && { start: new Date(c.start).toISOString(), end: c.allDay ? new Date(`${plus(c.end!.slice(0, 10), 1)}T00:00`).toISOString() : new Date(c.end!).toISOString() }) } as typeof e] : [])) } })
    try {
      const r = await api<{ event?: string }>('/api/event', c ? { do: 'update', id: ev.id, ...c } : { do: 'delete', id: ev.id }), was = { title: ev.title, place: ev.place, ...eventTimes(ev) }
      const undo = c ? { do: 'update', id: r.event, ...was } : { do: 'create', calendar: ev.home, free: !ev.busy, ...was }
      toast(said, { id: 'said', action: ev.guests ? undefined : { label: 'Undo', onClick: () => api('/api/event', undo).then(load, e => toast.error(e.message)) } })
      return true
    } catch (e) { toast.error((e as Error).message); return false } finally { busy.current--; load() }
  }, [load])
  /** Answers an invitation. The organizer sees it. */
  const reply = useCallback(async (ev: Ev, answer: Reply) => {
    const say = async (a: Reply, back?: Reply) => {
      busy.current++
      setState(s => s && { ...s, calendar: { ...s.calendar, events: s.calendar.events.map(e => (e.id === ev.id ? { ...e, reply: a, declined: a === 'no' } : e)) } })
      try {
        await api('/api/event', { do: 'reply', id: ev.id, reply: a })
        toast(`You answered ${a} to “${ev.title}”`, { id: 'said', description: undefined, action: back ? { label: 'Undo', onClick: () => say(back) } : undefined })
      } catch (e) { toast.error((e as Error).message) } finally { busy.current--; load() }
    }
    await say(answer, ev.reply && ev.reply !== 'none' ? ev.reply : undefined)
  }, [load])
  /** Drops an event on another day or time. One with guests is shown first, because Google tells them. */
  const moveEvent = useCallback((ev: Ev, day: string, minute?: number) => {
    const length = +ev.end - +ev.start, from = new Date(`${day}T00:00`)
    if (minute !== undefined) from.setHours(0, minute); else from.setHours(ev.start.getHours(), ev.start.getMinutes())
    const c = eventTimes({ ...ev, start: from, end: new Date(+from + length) })
    if (c.start === eventTimes(ev).start) return
    if (ev.guests) setEditing({ event: ev, change: c })
    else changeEvent(ev, c, `Moved “${ev.title}” in your calendar`)
  }, [changeEvent])

  const derived = useMemo(() => {
    if (!state) return null
    const events = readEvents(state), cache = new Map<string, DayInfo>(), hints = suggest(state.items, events, state.settings, today, now)
    return { events, hints, info: (d: string) => { if (!cache.has(d)) cache.set(d, dayInfo(d, state.items, events, state.settings, d === today ? now : undefined, hints)); return cache.get(d)! } }
  }, [state, today, now])

  /** When it ended and how long it took. The end is the click on Done until he says otherwise. */
  const correct = useCallback((i: Item, was: Round, id = i.id): ReactNode => {
    const fix = (c: Partial<Round>) => {
      const now = { ...was, ...c }
      change([i.repeat ? { op: 'session', id, was, ...c } : { op: 'update', id, changes: c }], c.took ? `“${shortName(i)}” took ${short(c.took)}` : `“${shortName(i)}” ended at ${clock(now.ended)}`, c.took ? undefined : to => correct(i, now, to))
    }
    // an end that's still to come today was yesterday's
    return <HowLong key={was.ended} plan={i.took ? null : i.minutes ?? 60} ended={was.ended} onPick={took => fix({ took })} onEnded={ended => { const d = new Date(); fix({ ended, ...(was.done === iso(d) && toMin(ended) > d.getHours() * 60 + d.getMinutes() ? { done: plus(was.done, -1) } : {}) }) }} />
  }, [change])
  /** Done means it ended just now. The time goes into its note. */
  const finish = useCallback((i: Item) => {
    const d = new Date(), at = { done: iso(d), ended: fromMin(d.getHours() * 60 + d.getMinutes()) }
    return change([{ op: 'finish', id: i.id, ...at }], i.repeat ? `Done. “${shortName(i)}” moved to its next day` : `Finished “${shortName(i)}”`, id => correct(i, { ...at, took: i.took ?? i.minutes ?? 30 }, id))
  }, [change, correct])
  /** Asks again about an earlier round of a repeating plan. */
  const fixRound = useCallback((i: Item, r: Round) => { toast(`“${shortName(i)}” took ${short(r.took)}`, { id: 'said', duration: 15000, description: correct(i, r), action: undefined }) }, [correct])
  const move = useCallback((i: Item, to: string, time?: string) => {
    const changes: Record<string, unknown> = {}
    if (to !== i.day) changes.day = to
    if (time !== undefined && time !== i.time) changes.time = time
    if (!isDate(to) && i.time) changes.time = ''
    // dropping it on an hour is a yes to that hour, and without one it leaves the calendar
    const accepted = isDate(to) && (time ?? i.time) ? (time || i.accepted ? 'yes' : '') : ''
    if (accepted !== i.accepted) changes.accepted = accepted
    if (!Object.keys(changes).length) return
    const when = to ? dayLabel(to, iso(new Date())) : ''
    change([{ op: 'update', id: i.id, changes }], when ? `Moved “${shortName(i)}” to ${/^(Today|Tomorrow|Yesterday|This week)$/.test(when) ? when.toLowerCase() : when}${isDate(to) && !(time ?? i.time) && to > plus(today, AHEAD) ? '. It waits on the left until it’s three days away' : ''}` : `“${shortName(i)}” has no day now`)
  }, [change, today])
  /** Takes a task off the calendar, or out of another list, and puts it in one of the three lists. */
  const shelve = useCallback((i: Item, to: List) => {
    const status = to === 'To do soon' ? (['Later', 'Tentative'].includes(i.status) ? statusFor(i, 'To do') : i.status) : to === 'To do later' ? 'Later' : 'Tentative'
    const back = to === 'To do soon' && !!i.due && i.due <= plus(today, AHEAD) // a deadline this close is always planned
    change([{ op: 'update', id: i.id, changes: { ...(status !== i.status && { status }), ...(i.day && { day: '' }), ...(i.time && { time: '' }), ...(i.accepted && { accepted: '' }) } }], back ? `“${shortName(i)}” is due soon, so the planner still suggests a time` : `Moved “${shortName(i)}” to ${to}`)
  }, [change, today])
  /** Turns suggested times into real ones. A repeating plan keeps its day, and every round gets the time. */
  const keep = useCallback((hs: Hint[]) => {
    const once = hs.filter((h, n) => hs.findIndex(x => x.item.id === h.item.id) === n), [h] = once
    if (!h) return
    change(once.map(h => ({ op: 'update', id: h.item.id, changes: { time: fromMin(h.from), accepted: 'yes', ...(!h.again && h.day !== h.item.day && { day: h.day }) } })), once.length > 1 ? `Added ${once.length} tasks to your calendar` : `“${shortName(h.item)}” is on your calendar at ${clock(fromMin(h.from))}`)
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
  /** Puts back what the planner moved this morning. */
  const undoMoves = useCallback(async (token: string) => { try { await api('/api/undo', { token }); toast('Put everything back where it was', { id: 'said', action: undefined, description: undefined }) } catch (e) { toast.error((e as Error).message) } finally { load() } }, [load])
  /** His answer to “Did you do this?”. */
  const answer = useCallback(async (id: string, yes: boolean) => { try { await api('/api/notice', { id, yes }); if (yes) toast('Checked it off', { id: 'said', action: undefined, description: undefined }) } catch (e) { toast.error((e as Error).message) } finally { load() } }, [load])
  const openFile = useCallback(async (id: string, link: string) => { try { await api('/api/open', { id, link }) } catch (e) { toast.error((e as Error).message) } }, [])
  const saveSettings = useCallback(async (b: unknown) => { try { await api('/api/settings', b); await load() } catch (e) { toast.error((e as Error).message) } }, [load])
  const voice = useCallback(<T,>(b: Record<string, unknown>) => api<T>('/api/voice', b), [])
  const sort = useCallback((text: string) => api<{ by: 'model' | 'rules'; items: { words: string; area: string; minutes: number }[] }>('/api/sort', { text }), [])

  if (!state || !derived) return { ready: false as const, lost, load }
  return { ready: true as const, lost, load, state, events: derived.events, info: derived.info, view, go, mode: modes[view], setMode, tab: tabs[view], setTab, school, place, day, setDay, span, setSpan, step, today, now, editing, edit: setEditing, writing, setWriting, spoken, setSpoken, voice, here: openTab(view, tabs[view], state), openFile, changeEvent, moveEvent, change, finish, fixRound, move, shelve, keep, answer, undoMoves, hints: derived.hints, send, sendAll, picked, setPicked, pick, tap, menu, openMenu, menuFor, reply, saveSettings, sort, items: state.items, live: state.items.filter(i => i.status !== 'Done'), late: state.items.filter(i => late(i, today)) }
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
