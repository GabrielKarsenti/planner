import { useDraggable, useDroppable } from '@dnd-kit/core'
import { createContext, Fragment, useContext, useState, type PointerEventHandler } from 'react'
import { CalendarDays, Plus, Repeat2 } from 'lucide-react'
import { cardsIn, COLUMNS, type Column } from '../lib/board'
import { ago, chatPlace } from '../lib/chats'
import { clock, dayLabel, isDate, short } from '../lib/dates'
import { shortName, type Chat, type Item, type Tab } from '../lib/types'
import { usePlanner } from '../store'
import { AddTask } from './Bits'
import { ChatLink, CheckOff, Due, Spent } from './Row'

/** Where a held card would land. */
export const SlotContext = createContext<{ column: string; index: number; height: number; id: string } | null>(null)
const RECENT = 15

/** Trello-style columns. Drag cards between them, or up and down to put them in order. */
export function Board({ items, chats, tab, area, label }: { items: Item[]; chats: Chat[]; tab?: Tab; area?: 'Classes'; label: (i: Item) => string }) {
  const { order } = usePlanner().state
  return <div className="board page">{chats.length > 0 && <Chats chats={chats} named={!tab} />}{COLUMNS.map(c => <Lane key={c} name={c} cards={cardsIn(items, c, order)} tab={tab} area={area} label={label} />)}</div>
}

/** The section's chats from Claude that have no card yet. Drag one into a column to make it a card that stays linked. */
function Chats({ chats, named }: { chats: Chat[]; named: boolean }) {
  const [all, setAll] = useState(false), shown = all ? chats : chats.slice(0, RECENT)
  return (
    <section className="lane talks" aria-label="Claude chats"><div className="lane-box">
      <h2>Claude chats<small>{chats.length}</small></h2>
      <div className="cards">
        {shown.map(c => <ChatCard key={c.id} chat={c} label={named ? c.tab : ''} />)}
        {chats.length > shown.length && <button className="link" onClick={() => setAll(true)}>Show {chats.length - shown.length} older</button>}
      </div>
    </div></section>
  )
}

export function ChatCard({ chat, label }: { chat: Chat; label: string }) {
  const p = usePlanner(), { setNodeRef, listeners, isDragging } = useDraggable({ id: `chat-${chat.id}`, data: { chat } })
  return (
    <article ref={setNodeRef} className="card talk" data-area={chatPlace(chat, p.state).area} data-held={isDragging || undefined} onPointerDown={listeners?.onPointerDown as PointerEventHandler | undefined}>
      {label && <span className="tag">{label}</span>}
      <a className="card-main" href={chat.link} draggable={false} title="Open in Claude"><span className="title">{chat.title}</span>{chat.note && <span className="next">{chat.note}</span>}</a>
      <footer>{chat.asks && <b>Waiting for you</b>}<span className="when">{ago(chat.last, Date.now())}</span></footer>
      <button className="sq" aria-label={`Make a card from “${chat.title}”`} title="Make a card" onPointerDown={e => e.stopPropagation()} onClick={() => p.adopt(chat, { status: 'To do' })}><Plus size={14} /></button>
    </article>
  )
}

function Lane({ name, cards, tab, area, label }: { name: Column; cards: Item[]; tab?: Tab; area?: 'Classes'; label: (i: Item) => string }) {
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
      {name !== 'Done' && <AddTask area={area ?? tab?.area} project={tab?.project} status={name} card />}
    </div></section>
  )
}

function Card({ item, label }: { item: Item; label: string }) {
  const p = usePlanner(), { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `card-${item.id}`, data: { item, card: true } }), done = item.status === 'Done'
  const day = item.day && !done ? dayLabel(item.day, p.today) : '', facts = day || item.chat || item.minutes || item.took || done || (item.due && !done) || item.repeat
  return (
    <article ref={setNodeRef} className="card" data-card={item.id} data-area={item.area} data-done={done || undefined} data-held={isDragging || undefined} {...listeners}>
      {label && <span className="tag">{label}</span>}
      <CheckOff item={item} />
      <button className="card-main" {...attributes} role="button" aria-roledescription="draggable card" onClick={() => p.edit({ item })}>
        <span className="title">{shortName(item)}</span>
        {item.next && !done && <span className="next">{item.next}</span>}
      </button>
      {facts && <footer><Due item={item} />{day && <span className="when" data-late={(isDate(item.day) && item.day < p.today) || undefined}><CalendarDays size={11} />{day}{item.time && `, ${clock(item.time)}`}</span>}{done && item.done && <span className="when">{dayLabel(item.done, p.today)}</span>}<Spent item={item} />{item.repeat && <Repeat2 className="rep" size={13} aria-label={`Repeats: ${item.repeat}`} />}<ChatLink item={item} /></footer>}
    </article>
  )
}
