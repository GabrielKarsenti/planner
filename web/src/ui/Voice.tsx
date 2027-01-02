import { Mic, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { shortName } from '../lib/types'
import { dayWords, fromSpeech, type Said } from '../lib/spoken'
import { AREAS } from '../lib/types'
import { usePlanner } from '../store'

const base64 = (f: Float32Array) => { const b = new Uint8Array(f.buffer); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s) }
interface Take { stop: () => void; talk: string; queue: Promise<unknown>; over: boolean }

/** Listens while he talks about his week, then hands the plans to the window where they are checked. */
export function Voice() {
  const p = usePlanner(), take = useRef<Take | null>(null), level = useRef<HTMLSpanElement>(null), foot = useRef<HTMLParagraphElement>(null)
  const [on, setOn] = useState<'' | 'start' | 'listen' | 'think'>(''), [text, setText] = useState(''), [problem, setProblem] = useState('')
  const latest = useRef(p); latest.current = p

  const close = () => { const t = take.current; take.current = null; if (t) { t.over = true; t.stop(); if (t.talk) p.voice({ do: 'cancel', talk: t.talk }).catch(() => {}) } setOn(''); setText(''); setProblem('') }
  const fail = (e: unknown) => { const t = take.current; take.current = null; if (t) { t.over = true; t.stop() } setOn('')
    setProblem(e instanceof DOMException ? (e.name === 'NotAllowedError' ? 'The planner may not use the microphone. Allow it for this page, then try again.' : 'No microphone was found.') : (e as Error).message) }

  const start = async () => {
    setText(''); setProblem(''); setOn('start')
    const t: Take = { stop: () => {}, talk: '', queue: Promise.resolve(), over: false }
    take.current = t
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } })
      const sound = new AudioContext()
      t.stop = () => { mic.getTracks().forEach(x => x.stop()); sound.close().catch(() => {}) }
      if (t.over) return t.stop()
      await sound.audioWorklet.addModule('/listen.js')
      const { names } = latest.current.state, waiting: Float32Array[] = []
      const send = (f: Float32Array) => { t.queue = t.queue.then(async () => { if (t.over) return; const r = await p.voice<{ text: string }>({ do: 'sound', talk: t.talk, samples: base64(f), rate: sound.sampleRate }); if (!t.over && r.text) setText(r.text) }).catch(e => { if (!t.over) fail(e) }) }
      const node = new AudioWorkletNode(sound, 'listen')
      node.port.onmessage = e => {
        const f = e.data as Float32Array, loud = Math.sqrt(f.reduce((n, x) => n + x * x, 0) / f.length)
        level.current?.style.setProperty('--loud', String(Math.min(1, loud * 9)))
        if (t.talk) send(f); else waiting.push(f) // the first words are kept until the model is ready
      }
      sound.createMediaStreamSource(mic).connect(node)
      setOn('listen')
      const r = await p.voice<{ talk: string }>({ do: 'begin', names: [...names.projects, ...names.courses, ...names.students] })
      if (t.over) return void p.voice({ do: 'cancel', talk: r.talk }).catch(() => {})
      t.talk = r.talk; waiting.splice(0).forEach(send)
    } catch (e) { if (!t.over) fail(e); else t.stop() }
  }

  const plan = async (said: string) => {
    setOn('think'); setProblem('')
    const { state, live, today, now, info } = latest.current, n = state.names
    const mine = {}; job.current = mine
    try {
      const r = await p.voice<{ plans: Said[]; changed: string }>({ do: 'plan', text: said, days: dayWords(today), places: [...AREAS, ...n.projects, ...n.courses.filter(c => !n.past?.includes(c)), ...(n.lifestyle ?? [])], tasks: live.map(shortName) })
      if (job.current !== mine) return
      const rows = fromSpeech(r.plans, r.changed, live, n, today, now, state.settings, info, said)
      setOn('')
      if (!rows.length) return setProblem('I didn’t hear a plan in that. Try again and say what you want to get done.')
      setText(''); p.setSpoken({ rows, text: said }); p.setWriting(true)
    } catch (e) { if (job.current === mine) { setOn(''); setProblem((e as Error).message) } }
  }
  const job = useRef<object | null>(null)

  const finish = async () => {
    const t = take.current
    if (!t?.talk) return close()
    t.stop(); setOn('think')
    try {
      await t.queue
      if (t.over) return
      const r = await p.voice<{ text: string }>({ do: 'finish', talk: t.talk })
      if (t.over) return
      take.current = null
      if (!r.text) { setOn(''); return setProblem('I didn’t hear anything. Check which microphone is chosen, then try again.') }
      setText(r.text); await plan(r.text)
    } catch (e) { if (!t.over) fail(e) }
  }
  const leave = () => { job.current = null; close() }

  const open = !!on || !!problem
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); leave() } if (e.key === 'Enter' && on === 'listen' && !(e.target as Element).closest?.('.talk, .talk-open')) { e.preventDefault(); finish() } }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  useEffect(() => { foot.current?.scrollTo(0, 1e6) }, [text])
  useEffect(() => () => { const t = take.current; if (t) { t.over = true; t.stop() } }, [])

  return <span className="talking">
    <button className="sq talk-open" aria-label={on === 'listen' ? 'Done talking' : 'Plan by talking'} title={on === 'listen' ? 'Done talking' : 'Plan by talking'} aria-pressed={!!on} disabled={on === 'think'} onClick={() => (on === 'listen' ? finish() : on ? leave() : start())}><Mic size={15} /></button>
    {open && <div className="talk" role="region" aria-label="Plan by talking">
      <div className="talk-head"><span ref={level} className="ear" data-on={on || undefined}><Mic size={16} /></span>
        <b role="status">{problem ? 'That didn’t work' : on === 'think' ? 'Sorting your plans…' : on === 'start' ? 'Turning on the microphone…' : 'Listening'}</b>
        <button className="sq" aria-label="Cancel" title="Cancel" onClick={leave}><X size={16} /></button></div>
      <p ref={foot} className="words">{problem || text || <span className="hush">Say what you want to get done this week. Days, times and deadlines help, and you can change your mind as you go.</span>}</p>
      {problem && text && <p className="words hush">{text}</p>}
      {on === 'listen' && <button className="btn full" onClick={finish}>Done talking <kbd>↵</kbd></button>}
      {problem && <button className="btn full" onClick={() => (text ? plan(text) : start())}>Try again</button>}
    </div>}
  </span>
}
