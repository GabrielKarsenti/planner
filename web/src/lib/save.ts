import type { Op } from './types'

/** The Mac never answered, so nobody knows yet whether the change was saved. */
export class Lost extends Error {}

export async function api<T>(path: string, body?: unknown): Promise<T> { return JSON.parse(await ask(path, body)) as T }
/** The answer as text. What's already on its way is still sent when he closes the page. */
export async function ask(path: string, body?: unknown): Promise<string> {
  const sent = body === undefined ? undefined : JSON.stringify(body)
  let text: string, ok: boolean
  try {
    const r = await fetch(path, sent === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sent, keepalive: sent.length < 20000 })
    ok = r.ok; text = await r.text()
    if (ok) JSON.parse(text) // an answer that was cut off is no answer
  } catch { throw new Lost('The planner isn’t running. Double-click Start Planner to open it again.') }
  if (!ok) { let said = ''; try { said = JSON.parse(text).error } catch { /* no reason given */ } throw new Error(said || 'That didn’t save. Try again.') }
  return text
}

export interface Saved { undo: string; ids: string[] }
const PAUSES = [400, 1200, 3000], REST = 400
/**
 * Sends each change once. Every change has a name the Mac remembers, so when an answer gets lost the same change can be sent again and
 * is never done twice. A second click on the same thing joins the first one instead of doing it again.
 */
export function sender(post: (key: string, ops: Op[]) => Promise<Saved>, wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))) {
  const going = new Map<string, Promise<Saved>>(), unsure = new Map<string, string>()
  const nameOf = (ops: Op[]) => JSON.stringify(ops.map(o => (o.op === 'finish' ? [o.op, o.id] : o)))
  return {
    /** The same change, if it's on its way already. */
    going: (ops: Op[]) => going.get(nameOf(ops)),
    send(ops: Op[]): Promise<Saved> {
      const name = nameOf(ops), same = going.get(name)
      if (same) return same
      const key = unsure.get(name) ?? `web-${crypto.randomUUID()}`
      const run = (async () => {
        for (let n = 0; ; n++) {
          try { const r = await post(key, ops); unsure.delete(name); return r } catch (e) {
            if (!(e instanceof Lost)) { unsure.delete(name); throw e }
            if (n === PAUSES.length) { unsure.set(name, key); throw e }
            await wait(PAUSES[n])
          }
        }
      })()
      going.set(name, run)
      const over = () => { if (going.get(name) === run) going.delete(name) }
      // the second Enter on a new task can come just after the first one was saved
      run.then(() => (ops.some(o => o.op === 'create') ? void wait(REST).then(over) : over()), over)
      return run
    },
  }
}
