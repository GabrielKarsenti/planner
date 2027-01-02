import { MessageCircle, MousePointerClick, Square } from 'lucide-react'
import { useState } from 'react'
import { busyWith, NOW, WHO } from '../lib/sent'
import { usePlanner } from '../store'

/** Hands the task to Claude or Swoop, then shows how it's going. */
export function SendOff({ id, ready, onSend }: { id: string; ready: boolean; onSend: (to: 'claude' | 'swoop') => Promise<void> }) {
  const p = usePlanner(), sent = p.state.sent[id], [wait, setWait] = useState(''), busy = busyWith(sent)
  const has = p.state.has, claude = has?.claude !== false, swoop = has?.swoop !== false
  if (!sent && !claude && !swoop) return null
  const run = (what: string, go: () => Promise<unknown>) => async () => { setWait(what); try { await go() } finally { setWait('') } }
  return (
    <section className="send" aria-label="Hand it off">
      {sent && <div className="send-now" data-state={sent.state} role="status"><p><b>{WHO[sent.to]} {NOW[sent.state]}</b></p>{sent.state === 'waiting' && <p>Press Return in the Claude app to start it.{sent.place && ` The chat goes in your ${sent.place} section.`}</p>}{sent.note && <p>{sent.note}</p>}{sent.to === 'swoop' && sent.state === 'asks' && <p>Answer in Swoop’s bar.</p>}</div>}
      <div>
        {busy ? <button type="button" className="btn plain" disabled={!!wait} onClick={run('stop', () => p.send(id, 'stop'))}><Square size={12} />{wait === 'stop' ? 'Stopping…' : 'Stop'}</button> : <>
          {sent?.state === 'waiting' && <button type="button" className="btn plain" disabled={!!wait} onClick={run('stop', () => p.send(id, 'stop'))}>Never mind</button>}
          {claude && <button type="button" className="btn plain" disabled={!ready || !!wait} title="Opens a new Claude chat that goes in this task’s section" onClick={run('claude', () => onSend('claude'))}><MessageCircle size={14} />{wait === 'claude' ? 'Opening Claude…' : sent?.state === 'waiting' ? 'Open it again' : 'Send to Claude'}</button>}
          {swoop && <button type="button" className="btn plain" disabled={!ready || !!wait} title="Swoop does it in the apps on this Mac" onClick={run('swoop', () => onSend('swoop'))}><MousePointerClick size={14} />{wait === 'swoop' ? 'Starting Swoop…' : 'Send to Swoop'}</button>}</>}
      </div>
    </section>
  )
}
