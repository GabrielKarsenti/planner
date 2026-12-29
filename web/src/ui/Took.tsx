import { useState } from 'react'
import { nearby, readLength, short } from '../lib/dates'
import { TimeField } from './When'

/** A length you can just type: 45, 1h 20m or 1.5h. */
export function TookField({ value, onChange, label = 'Time taken', placeholder = 'Not set', enter }: { value: number | null; onChange: (m: number | null) => void; label?: string; placeholder?: string; enter?: boolean }) {
  const [text, setText] = useState<string | null>(null), [bad, setBad] = useState(false)
  const done = () => { if (text === null) return; const m = text.trim() ? readLength(text) : null; if (text.trim() && (!m || m > 6000)) return setBad(true); setText(null); setBad(false); onChange(m) }
  return <input className="time" aria-label={label} aria-invalid={bad || undefined} title={bad ? 'Type a length like 45, 1h 20m or 1.5h' : undefined} placeholder={placeholder} value={text ?? (value ? short(value) : '')} onFocus={e => e.target.select()} onChange={e => { setText(e.target.value); setBad(false) }} onBlur={() => { if (!enter) done() }}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done() } if (e.key === 'Escape' && text !== null) { e.stopPropagation(); setText(null); setBad(false) } }} />
}

/** Asked once after finishing something. Ignoring it is fine: it ended when Done was clicked, and took what was planned. */
export function HowLong({ plan, ended, onPick, onEnded }: { plan: number | null; ended: string; onPick: (m: number) => void; onEnded: (t: string) => void }) {
  return <span className="how-long"><label>Ended at <TimeField label="Ended at" value={ended} onChange={t => t && onEnded(t)} /></label>{plan && <><span>How long did it take?</span><span>{nearby(plan).map(m => <button key={m} type="button" onClick={() => onPick(m)}>{short(m)}</button>)}<TookField enter label="Another length" placeholder="1h 20m" value={null} onChange={m => m && onPick(m)} /></span></>}</span>
}
