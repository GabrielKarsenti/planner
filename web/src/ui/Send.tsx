import { MessageCircle, MousePointerClick, Square } from 'lucide-react'
import { useState } from 'react'
import { busyWith, NOW, WHO } from '../lib/sent'
import { usePlanner } from '../store'

/** Hands the task to Claude or Swoop, then shows how it's going. */
export function SendOff({ id, ready, onSend }: { id: string; ready: boolean; onSend: (to: 'claude' | 'swoop') => Promise<void> }) {
  const p = usePlanner(), sent = p.state.sent[id], [wait, setWait] = useState(''), busy = busyWith(sent)
  const run = (what: string, go: () => Promise<unknown>) => async () => { setWait(what); try { await go() } finally { setWait('') } }
  return (
    <section className="send" aria-label="Hand it off">
      {sent && <div className="send-now" data-state={sent.state} role="status"><p><b>{WHO[sent.to]} {NOW[sent.state]}</b>{sent.to === 'claude' && <span> in {sent.place}</span>}</p>{sent.note && <p>{sent.note}</p>}{sent.to === 'swoop' && sent.state === 'asks' && <p>Answer in Swoop’s bar.</p>}</div>}
      <div>
        {sent?.to === 'claude' && sent.state !== 'working' && <button type="button" className={sent.state === 'asks' ? 'btn' : 'btn plain'} disabled={!!wait} onClick={run('open', async () => { if (await p.send(id, 'open')) p.edit(null) })}><MessageCircle size={14} />{wait === 'open' ? 'Opening…' : sent.state === 'asks' ? 'Answer in Claude' : 'Open the chat'}</button>}
        {busy ? <button type="button" className="btn plain" disabled={!!wait} onClick={run('stop', () => p.send(id, 'stop'))}><Square size={12} />{wait === 'stop' ? 'Stopping…' : 'Stop'}</button> : <>
          <button type="button" className="btn plain" disabled={!ready || !!wait} title="Starts a new Claude chat in this project’s folder" onClick={run('claude', () => onSend('claude'))}><MessageCircle size={14} />{wait === 'claude' ? 'Starting Claude…' : 'Send to Claude'}</button>
          <button type="button" className="btn plain" disabled={!ready || !!wait} title="Swoop does it in the apps on this Mac" onClick={run('swoop', () => onSend('swoop'))}><MousePointerClick size={14} />{wait === 'swoop' ? 'Starting Swoop…' : 'Send to Swoop'}</button></>}
      </div>
    </section>
  )
}
