import { ListChecks, MessageCircle, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { busyWith, forClaude, MOST } from '../lib/sent'
import { usePlanner } from '../store'

/** Over a list: start picking tasks, or pick the ones that already say they're for Claude. */
export function Select({ short }: { short?: boolean }) {
  const p = usePlanner(), ready = p.live.filter(i => forClaude(i) && !p.state.sent[i.id])
  if (p.picked || !p.live.length) return null
  return (
    <div className="select" data-short={short || undefined}>
      {ready.length > 1 && <button aria-label={`Pick the ${ready.length} for Claude`} onClick={() => p.setPicked(ready.slice(0, MOST).map(i => i.id))} title={ready.map(i => i.next || i.title).join('\n')}><MessageCircle size={13} />{ready.length}<span>for Claude</span></button>}
      <button onClick={() => p.setPicked([])} title="Pick several tasks to send to Claude together. You can also hold ⌘ and click them."><ListChecks size={14} />Select</button>
    </div>
  )
}

/** While tasks are being picked: how many, and sending them all. */
export function SendSeveral() {
  const p = usePlanner(), n = p.picked?.length ?? 0, [wait, setWait] = useState(false), on = !!p.picked
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog]')) p.setPicked(null) }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [on, p.setPicked])
  if (!p.picked) return null
  const ids = p.picked.filter(id => p.live.some(i => i.id === id) && !busyWith(p.state.sent[id]))
  return (
    <div className="several" role="region" aria-label="Selected tasks">
      <p role="status">{n ? <><b>{n}</b> selected</> : 'Click the tasks to send'}</p>
      <button className="btn" disabled={!ids.length || wait} title="One message in Claude, and a chat for each task" onClick={async () => { setWait(true); await p.sendAll(ids); setWait(false) }}><MessageCircle size={14} />{wait ? 'Opening Claude…' : n > 1 ? `Send all ${n} to Claude` : 'Send to Claude'}</button>
      <button className="sq" aria-label="Stop selecting" title="Stop selecting" onClick={() => p.setPicked(null)}><X size={16} /></button>
    </div>
  )
}
