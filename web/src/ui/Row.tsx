import { useDraggable } from '@dnd-kit/core'
import { Check, Flag, MessageCircle, Repeat2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { ago } from '../lib/chats'
import { hueOf } from '../lib/color'
import { clock, dayLabel, dueLabel, isDate, long, short } from '../lib/dates'
import { NOW, WHO } from '../lib/sent'
import { shortName, under, type Item } from '../lib/types'
import { usePlanner } from '../store'

export function CheckOff({ item }: { item: Item }) {
  const p = usePlanner(), done = item.status === 'Done'
  if (p.picked && !done) return <button className="check box" role="checkbox" aria-checked={p.picked.includes(item.id)} aria-label={`Select “${shortName(item)}”`} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); p.pick(item) }}><Check size={10} strokeWidth={4} /></button>
  return <button className="check" aria-pressed={done} aria-label={done ? `Put “${item.title}” back` : `Finish “${item.title}”`}
    onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
    onClick={e => { e.stopPropagation(); if (done) p.change([{ op: 'update', id: item.id, changes: { status: item.kind === 'plan' ? 'To do' : 'In progress' } }], `Put “${item.title}” back`); else p.finish(item) }}><Check size={10} strokeWidth={4} /></button>
}
export const Channel = ({ item }: { item: Pick<Item, 'area' | 'project'> & { tab?: string } }) => <span className="channel" data-p={hueOf(item, usePlanner().state.tabs)}><i>#</i>{item.project || item.area}</span>
/** Open cards show the estimate. Finished ones show how long they took: “about” until the owner types his own time. */
export function Spent({ item }: { item: Item }) {
  const done = item.status === 'Done', m = done ? item.took ?? item.minutes : item.minutes, sure = done && item.took && !item.tookGuess
  return m ? <span className="time" data-sure={sure || undefined} title={sure ? `Took ${long(m)}` : `${done ? 'Took' : 'Should take'} about ${long(m)}`}>{!sure && (done || item.guessed) ? `about ${short(m)}` : short(m)}</span> : null
}

export function Due({ item }: { item: Item }) {
  const p = usePlanner()
  if (!item.due || item.status === 'Done') return null
  return <span className="due" data-late={item.due <= p.today || undefined} title={dueLabel(item.due, p.today)}><Flag size={11} />{dueLabel(item.due, p.today)}</span>
}
/** Opens the Claude chat a task came from. */
export function ChatLink({ item }: { item: Item }) {
  const p = usePlanner(), chat = p.state.chats.find(c => c.link === item.chat), sent = item.status === 'Done' ? undefined : p.state.sent[item.id]
  if (sent) return <span className="chat-link sent" data-state={sent.state} title={sent.note || undefined}>{WHO[sent.to]} {NOW[sent.state]}</span>
  if (!item.chat) return null
  const asks = chat?.asks && item.status !== 'Done'
  return <a className="chat-link" href={item.chat} draggable={false} data-asks={asks || undefined} title={chat ? `Open “${chat.title}”${chat.note && `. ${chat.note}`}` : 'Open the chat'} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}><MessageCircle size={12} />{asks ? 'Waiting for you' : chat ? ago(chat.last, Date.now()) : 'Chat'}</a>
}
const drag = (item: Item, id = item.id, onCalendar = false) => ({ id, data: { item, onCalendar } })

/** One line in a list. */
export function Row({ item, show = [], children }: { item: Item; show?: ('day' | 'next' | 'time')[]; children?: ReactNode }) {
  const p = usePlanner(), { setNodeRef, listeners, attributes, isDragging } = useDraggable(drag(item))
  return (
    <div ref={setNodeRef} className="row" data-p={hueOf(item)} data-picked={p.picked?.includes(item.id) || undefined} onContextMenu={p.menuFor({ item })} data-done={item.status === 'Done' || undefined} data-held={isDragging || undefined} {...listeners}>
      <CheckOff item={item} />
      <button className="row-main" {...attributes} role="button" aria-roledescription="draggable task" onClick={e => p.tap(item, e)}>
        <span className="title">{shortName(item)}</span>
        {show.includes('next') && under(item) && <span className="next">{under(item)}</span>}
      </button>
      {item.repeat && <Repeat2 className="rep" size={13} aria-label={`Repeats: ${item.repeat}`} />}
      {show.includes('day') && item.day && <span className="when" data-late={(isDate(item.day) && item.day < p.today) || undefined}>{dayLabel(item.day, p.today)}</span>}
      {show.includes('time') && item.time && <span className="when">{clock(item.time)}</span>}
      <Due item={item} />
      {children}
      <Channel item={item} />
      <ChatLink item={item} />
      {item.status === 'Done' && item.done && <span className="when">{dayLabel(item.done, p.today)}</span>}
      <Spent item={item} />
    </div>
  )
}

/** A task for any time that day, at the top of its column. */
export function Chip({ item }: { item: Item }) {
  const p = usePlanner(), { setNodeRef, listeners, attributes, isDragging } = useDraggable(drag(item, `chip-${item.id}`, true))
  return <button ref={setNodeRef} className="chip" data-p={hueOf(item)} data-held={isDragging || undefined} {...attributes} {...listeners} role="button" aria-roledescription="draggable task" title={item.title} data-picked={p.picked?.includes(item.id) || undefined} onContextMenu={p.menuFor({ item })} onClick={e => p.tap(item, e)}>{item.time && <b>{clock(item.time).replace(/ ([AP])M/, (_, x) => x.toLowerCase())} </b>}{shortName(item)}</button>
}
