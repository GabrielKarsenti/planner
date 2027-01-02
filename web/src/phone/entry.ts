import type { State } from '../lib/types'
import { alerts, apply, picture, reader, type Prefs } from './rules'

/** What Swift calls. Everything goes in and out as text, so there is one place where the two languages meet. */
let last = '', state: State | null = null
const read = (text: string) => { if (text !== last || !state) { state = JSON.parse(text); last = text } return state! }
const now = (ms: number) => new Date(ms)
Object.assign(globalThis, {
  picture: (text: string, waiting: string, prefs: string, ms: number) => JSON.stringify(picture(reader(apply(read(text), JSON.parse(waiting), now(ms))), JSON.parse(prefs) as Prefs, now(ms))),
  plans: (text: string, waiting: string, times: number[], days: number) => { const p = reader(apply(read(text), JSON.parse(waiting), times.length ? now(Math.min(...times)) : undefined)); return JSON.stringify(times.map(t => p.plan(now(t), days))) },
  reminders: (text: string, waiting: string, prefs: string, ms: number) => JSON.stringify(alerts(reader(apply(read(text), JSON.parse(waiting), now(ms))).plan(now(ms)), JSON.parse(prefs) as Prefs, now(ms))),
})
