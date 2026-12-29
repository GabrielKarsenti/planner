import * as Popover from '@radix-ui/react-popover'
import { Check, ListChecks, MessageCircle, Trash2 } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { busyWith } from '../lib/sent'
import { shortName, type Ev, type Item } from '../lib/types'
import { usePlanner } from '../store'
import { Pick } from './Colors'

/** The right-click menu on an event or a task, where the pointer is. */
export function Menu() {
  const p = usePlanner(), m = p.menu, last = useRef(m), box = useRef({ getBoundingClientRect: () => new DOMRect(last.current?.x, last.current?.y, 0, 0) })
  if (m) last.current = m
  const now = m && ('event' in m ? p.events.find(e => e.id === m.event.id) ?? m.event : p.items.find(i => i.id === m.item.id))
  return (
    <Popover.Root key={m ? `${m.x}|${m.y}` : ''} open={!!m && !!now} onOpenChange={o => !o && p.openMenu(null)}>
      <Popover.Anchor virtualRef={box} />
      <Popover.Portal>
        <Popover.Content className="pop menu" side="right" align="start" sideOffset={2} collisionPadding={8} onCloseAutoFocus={e => { e.preventDefault(); if (document.activeElement === document.body) last.current?.from?.focus() }} aria-label={m ? `Options for ${'event' in m ? m.event.title : shortName(m.item)}` : undefined}>
          {m && now && ('event' in m ? <ForEvent ev={now as Ev} /> : <ForTask item={now as Item} />)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function Line({ icon, children, onClick, off, danger }: { icon: ReactNode; children: ReactNode; onClick: () => void; off?: string; danger?: boolean }) {
  const p = usePlanner()
  return <button className="menu-line" data-danger={danger || undefined} disabled={!!off} onClick={() => { p.openMenu(null); onClick() }}>{icon}<span>{children}{off && <small>{off}</small>}</span></button>
}

const ANSWERS = [['yes', 'Yes'], ['no', 'No'], ['maybe', 'Maybe']] as const
function ForEvent({ ev }: { ev: Ev }) {
  const p = usePlanner(), { colors } = p.state
  return <>
    {ev.canReply && <div className="going" role="group" aria-label="Going?"><span>Going?</span>{ANSWERS.map(([a, name]) => <button key={a} aria-pressed={ev.reply === a} onClick={() => { p.openMenu(null); if (ev.reply !== a) p.reply(ev, a) }}>{ev.reply === a && <Check size={13} />}{name}</button>)}</div>}
    <Line icon={<Trash2 size={15} />} danger off={ev.can ? undefined : ev.guests || ev.canReply ? 'Only the person who made it can' : 'This calendar can’t be changed here'}
      onClick={() => (ev.guests ? p.edit({ event: ev }) : p.changeEvent(ev, null, `Deleted “${ev.title}” from your calendar`))}>{ev.guests && ev.can ? 'Delete…' : 'Delete'}</Line>
    <hr />
    <Pick name={ev.title} color={(colors[ev.hue] ?? { color: '' }).color} own={ev.hue === ev.key} back="Default" save={c => { p.openMenu(null); p.saveSettings({ colors: { [ev.key]: c } }) }} />
  </>
}

function ForTask({ item }: { item: Item }) {
  const p = usePlanner(), done = item.status === 'Done', sent = p.state.sent[item.id]
  return <>
    {!done && <Line icon={<Check size={15} />} onClick={() => p.finish(item)}>Mark done</Line>}
    {!done && <Line icon={<MessageCircle size={15} />} off={busyWith(sent) ? 'It’s already being worked on' : undefined} onClick={() => p.send(item.id, 'claude')}>Send to Claude</Line>}
    {!done && <Line icon={<ListChecks size={15} />} onClick={() => p.pick(item)}>{p.picked?.includes(item.id) ? 'Unselect' : 'Select, to send several'}</Line>}
    {item.kind !== 'open' && <><hr /><Line icon={<Trash2 size={15} />} danger onClick={() => p.change([{ op: 'delete', id: item.id }], `Deleted “${item.title}”`)}>Delete</Line></>}
    {done && item.kind === 'open' && <p className="hint">This one is finished.</p>}
  </>
}
