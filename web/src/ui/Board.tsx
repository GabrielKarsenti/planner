import { useDraggable, useDroppable } from '@dnd-kit/core'
import { createContext, Fragment, useContext, useState } from 'react'
import { CalendarDays, Repeat2 } from 'lucide-react'
import { hueOf } from '../lib/color'
import { cardsIn, COLUMNS, type Column } from '../lib/board'
import { clock, dayLabel, isDate, short } from '../lib/dates'
import { shortName, under, type Item, type Tab } from '../lib/types'
import { usePlanner } from '../store'
import { AddTask } from './Bits'
import { ChatLink, CheckOff, Due, Spent } from './Row'

/** Where a held card would land. */
export const SlotContext = createContext<{ column: string; index: number; height: number; id: string } | null>(null)
const RECENT = 15

/** Trello-style columns. Drag cards between them, or up and down to put them in order. */
export function Board({ items, tab, area, among, label }: { items: Item[]; tab?: Tab; area?: 'Classes'; among?: Tab[]; label: (i: Item) => string }) {
  const { order } = usePlanner().state
  return <div className="board page">{COLUMNS.map(c => <Lane key={c} name={c} cards={cardsIn(items, c, order)} tab={tab} area={area} among={among} label={label} />)}</div>
}

function Lane({ name, cards, tab, area, among, label }: { name: Column; cards: Item[]; tab?: Tab; area?: 'Classes'; among?: Tab[]; label: (i: Item) => string }) {
  const { setNodeRef, isOver } = useDroppable({ id: `col|${name}` }), slot = useContext(SlotContext), [all, setAll] = useState(false)
  const shown = name === 'Done' && !all ? cards.slice(0, RECENT) : cards, others = shown.filter(i => i.id !== slot?.id), from = shown.findIndex(i => i.id === slot?.id)
  const aim = slot?.column === name && !(from >= 0 && (from === slot.index || name === 'Done')) ? slot : null, gap = aim && <div className="slot" style={{ height: aim.height }} />
  const total = cards.reduce((sum, i) => sum + ((name === 'Done' ? i.took : null) ?? i.minutes ?? 0), 0)
  return (
    <section ref={setNodeRef} className="lane" data-over={isOver || undefined} aria-label={name}><div className="lane-box">
      <h2>{name}<small>{cards.length}</small>{total > 0 && <small className="sum" title={name === 'Done' ? 'Time these took, estimates included' : 'Estimated time for these cards'}>{total < 60 ? short(total) : `${Math.round(total / 60)}h`}</small>}</h2>
      <div className="cards" data-lane={name}>
        {shown.map(i => { const n = others.indexOf(i); return <Fragment key={i.id}>{n >= 0 && aim?.index === n && gap}<Card item={i} label={label(i)} /></Fragment> })}
        {aim && aim.index >= others.length && gap}
        {!shown.length && !aim && <p className="empty">{name === 'Done' ? 'Finished cards land here.' : 'Nothing here.'}</p>}
        {cards.length > shown.length && <button className="link" onClick={() => setAll(true)}>Show {cards.length - shown.length} older</button>}
      </div>
      {name !== 'Done' && <AddTask area={area ?? tab?.area} project={tab?.project} status={name} among={among} card />}
    </div></section>
  )
}

function Card({ item, label }: { item: Item; label: string }) {
  const p = usePlanner(), { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `card-${item.id}`, data: { item, card: true } }), done = item.status === 'Done'
  const day = item.day && !done ? dayLabel(item.day, p.today) : '', facts = day || item.chat || (p.state.sent[item.id] && !done) || item.minutes || item.took || done || (item.due && !done) || item.repeat
  return (
    <article ref={setNodeRef} className="card" data-card={item.id} data-p={hueOf(item)} data-picked={p.picked?.includes(item.id) || undefined} onContextMenu={p.menuFor({ item })} data-done={done || undefined} data-held={isDragging || undefined} {...listeners}>
      {label && <span className="tag">{label}</span>}
      <CheckOff item={item} />
      <button className="card-main" {...attributes} role="button" aria-roledescription="draggable card" onClick={e => p.tap(item, e)}>
        <span className="title">{shortName(item)}</span>
        {under(item) && <span className="next">{under(item)}</span>}
      </button>
      {facts && <footer><Due item={item} />{day && <span className="when" data-late={(isDate(item.day) && item.day < p.today) || undefined}><CalendarDays size={11} />{day}{item.time && `, ${clock(item.time)}`}</span>}{done && item.done && <span className="when">{dayLabel(item.done, p.today)}</span>}<Spent item={item} />{item.repeat && <Repeat2 className="rep" size={13} aria-label={`Repeats: ${item.repeat}`} />}<ChatLink item={item} /></footer>}
    </article>
  )
}
