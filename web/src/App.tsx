import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, rectIntersection, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragMoveEvent, type Modifier } from '@dnd-kit/core'
import { memo, useEffect, useRef, useState, type ContextType } from 'react'
import { Toaster } from 'sonner'
import { oneClickEach } from './lib/twice'
import { fromMin } from './lib/dates'
import type { Column } from './lib/board'
import { between, listOf, type List } from './lib/busy'
import { hueOf, paint } from './lib/color'
import { shortName, type Ev, type Item } from './lib/types'
import { PlannerProvider, usePlanner } from './store'
import { SlotContext } from './ui/Board'
import { EditSheet } from './ui/Edit'
import { WritePlans } from './ui/Composer'
import { EventSheet } from './ui/Event'
import { Menu } from './ui/Menu'
import { SendSeveral } from './ui/Several'
import { BoardsPage, WeekPage } from './ui/Pages'
import { AimContext } from './ui/Days'
import { Top } from './ui/Top'

/** On its own, so dragging a task doesn't redraw every row at each step. */
const Screen = memo(function Screen() {
  const p = usePlanner()
  return (
    <>
      <Top />
      <main>
        {p.lost && <p className="lost" role="alert">{p.lost}</p>}
        <Unread />
        {p.view === 'week' ? <WeekPage /> : <BoardsPage key={p.view} />}
      </main>
    </>
  )
})

/** Rows scrolled out of sight still reach behind the day names and the top bar, so they only count inside the lists. */
const over: CollisionDetection = a => {
  if (!a.pointerCoordinates) return rectIntersection(a)
  const r = document.querySelector('.days')?.getBoundingClientRect(), y = a.pointerCoordinates.y, inGrid = !!r && y >= r.top && y <= r.bottom
  const hits = pointerWithin(a).filter(h => inGrid === String(h.id).startsWith('time|') || /^(off|list)\|/.test(String(h.id))), list = hits.filter(h => String(h.id).startsWith('list|'))
  return list.length ? list : hits
}

interface Dragged { item?: Item; ev?: Ev; onCalendar?: boolean }
export const App = () => <PlannerProvider><Shell /></PlannerProvider>

function Shell() {
  const p = usePlanner(), pointer = useRef(0)
  const [held, setHeld] = useState<{ title: string; hue: string; minutes: number | null } | null>(null)
  const [aim, setAim] = useState<{ day: string; index: number; minute: number } | null>(null), target = aim && held ? { ...aim, length: held.minutes ?? 30, hue: held.hue } : null
  const [slot, setSlot] = useState<ContextType<typeof SlotContext>>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor))

  useEffect(oneClickEach, [])
  useEffect(() => {
    const track = (e: PointerEvent) => { pointer.current = e.clientY }
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,[role=dialog]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); p.setWriting(true) }
      if (e.key === 'a') { const add = document.querySelector<HTMLElement>('.page .add'); if (add) { e.preventDefault(); add.click() } }
      if (e.shiftKey && e.key === ' ') { e.preventDefault(); p.setDay(p.today) }
      if (e.shiftKey && document.querySelector('.days-view') && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); p.step(e.key === 'ArrowLeft' ? -1 : 1) }
    }
    addEventListener('pointermove', track); addEventListener('keydown', key)
    return () => { removeEventListener('pointermove', track); removeEventListener('keydown', key) }
  })

  // Which rows of a day's list is the pointer between, and what time does that make it? Read from the page itself, so scrolling while dragging stays right.
  const spot = (e: DragMoveEvent | DragEndEvent) => {
    const [kind, day] = String(e.over?.id ?? '').split('|'), list = kind === 'time' && document.querySelector<HTMLElement>(`[data-list="${day}"]`)
    if (!list) return null
    const { item, ev } = (e.active.data.current ?? {}) as Dragged, id = item?.id ?? ev?.id, all = [...list.querySelectorAll<HTMLElement>('[data-row]')], own = all.findIndex(n => n.dataset.row === id && !n.dataset.fixed), rows = all.filter((_, n) => n !== own)
    const y = 'clientY' in e.activatorEvent ? pointer.current : (e.active.rect.current.translated?.top ?? 0), n = rows.filter(r => { const b = r.getBoundingClientRect(); return y > b.top + b.height / 2 }).length
    if (own >= 0 && n === own) return null // still in its own place
    const span = (r?: HTMLElement) => (r ? { from: +r.dataset.from!, to: +r.dataset.to!, loose: !!r.dataset.loose } : null), length = ev ? Math.round((+ev.end - +ev.start) / 60000) : item?.minutes ?? 30
    return { day, index: own >= 0 && n > own ? n + 1 : n, minute: between(span(rows[n - 1]), span(rows[n]), length, p.state.settings.dayStart * 60, day === p.today ? p.now : undefined) }
  }
  // Which cards would a held card land between?
  const landing = (e: DragMoveEvent | DragEndEvent, id: string) => {
    const [kind, column] = String(e.over?.id ?? '').split('|')
    if (kind !== 'col') return null
    const cards = [...document.querySelectorAll<HTMLElement>(`[data-lane="${column}"] [data-card]`)].filter(n => n.dataset.card !== id), y = 'clientY' in e.activatorEvent ? pointer.current : (e.active.rect.current.translated?.top ?? 0)
    const index = column === 'Done' ? 0 : cards.filter(n => { const r = n.getBoundingClientRect(); return y > r.top + r.height / 2 }).length
    return { column, index, before: cards[index]?.dataset.card, after: cards[index - 1]?.dataset.card }
  }
  const underPointer: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => (activatorEvent && 'clientX' in activatorEvent && draggingNodeRect
    ? { ...transform, x: transform.x + (activatorEvent as PointerEvent).clientX - draggingNodeRect.left + 10, y: transform.y + (activatorEvent as PointerEvent).clientY - draggingNodeRect.top + 10 } : transform)
  return (
    <DndContext sensors={sensors} collisionDetection={over}
      onDragStart={e => { const { item, ev } = (e.active.data.current ?? {}) as Dragged; setHeld(ev ? { title: ev.title, hue: ev.hue, minutes: Math.round((+ev.end - +ev.start) / 60000) } : item ? { title: shortName(item), hue: hueOf(item, p.state.tabs), minutes: item.minutes } : null) }} onDragCancel={() => { setHeld(null); setAim(null); setSlot(null) }}
      onDragMove={e => { const s = spot(e); setAim(old => (old?.day === s?.day && old?.minute === s?.minute && old?.index === s?.index ? old : s))
        const { item } = (e.active.data.current ?? {}) as Dragged, id = item?.id, l = id ? landing(e, id) : null
        setSlot(old => (old?.column === l?.column && old?.index === l?.index ? old : l ? { column: l.column, index: l.index, id: id!, height: e.active.rect.current.initial?.height ?? 60 } : null)) }}
      onDragEnd={e => {
        const data = (e.active.data.current ?? {}) as Dragged, s = spot(e), id = data.item?.id, l = id ? landing(e, id) : null
        setHeld(null); setAim(null); setSlot(null)
        if (!e.over) return
        if (data.ev) {
          const [kind, day] = String(e.over.id).split('|')
          if (s) p.moveEvent(data.ev, s.day, s.minute)
          else if (kind === 'day' || kind === 'cell') p.moveEvent(data.ev, day)
          return
        }
        if (!data.item) return
        if (l) return p.place(data.item, l.column as Column, l.before, l.after)
        const [kind, day] = String(e.over.id).split('|')
        if (s) p.move(data.item, s.day, fromMin(s.minute))
        else if (kind === 'cell') p.move(data.item, day) // another day of the month, same time
        else if (kind === 'day') p.move(data.item, day, '') // the top of a day: any time that day
        else if (kind === 'list') { if (data.onCalendar || listOf(data.item, p.today) !== day) p.shelve(data.item, day as List) }
        else if (kind === 'off' && data.onCalendar) p.move(data.item, day, '') // back onto the list
      }}>
      <SlotContext value={slot}><AimContext value={target}>
        <style>{paint(p.state.colors)}</style>
        <div className={held ? 'app dragging' : 'app'}>
          <Screen />
        </div>
        <SendSeveral /><EditSheet /><EventSheet /><WritePlans /><Menu />
        <DragOverlay dropAnimation={null} modifiers={[underPointer]}>{held && <div className="held" data-p={held.hue}><i className="ring" />{held.title}</div>}</DragOverlay>
      </AimContext></SlotContext>
      <Toaster position="bottom-center" offset={p.picked ? 84 : undefined} visibleToasts={1} duration={6000} toastOptions={{ className: 'toast' }} />
    </DndContext>
  )
}

/** Says so when a note can't be read, or only partly, so a task never goes missing quietly. */
function Unread() {
  const p = usePlanner(), all = p.state.unread ?? [], one = all[0]
  if (!one) return null
  const item = p.items.find(i => i.id === one.id), name = item ? shortName(item) : one.id.replace(/^\w+\//, '').replace(/\.md$/, '')
  return <p className="lost" role="status">{item ? `“${name}”: ${one.why}, and the planner can’t read that.` : `The note “${name}” can’t be read. ${one.why}.`}{all.length > 1 && ` ${all.length - 1} more like it.`}{item && <> <button className="link" onClick={() => p.edit({ item })}>Open it</button></>}</p>
}
