import { afterEach, expect, test, vi } from 'vitest'
import { api, ask, Lost, sender, type Saved } from './save'
import type { Op } from './types'

const milk: Op[] = [{ op: 'create', fields: { title: 'milk' } }], done: Op[] = [{ op: 'finish', id: 'a', done: '2027-01-01', ended: '09:00' }], later: Op[] = [{ op: 'finish', id: 'a', done: '2027-01-01', ended: '09:01' }]
const yes: Saved = { undo: 't', ids: ['a'] }
/** A Mac that remembers the name of every change, like server.py does. */
function mac(plan: ('ok' | 'lost before' | 'lost after' | 'no')[]) {
  const keys: string[] = [], did = new Map<string, Op[]>()
  const post = async (key: string, ops: Op[]) => {
    keys.push(key); await Promise.resolve()
    const now = plan.shift() ?? 'ok'
    if (now === 'lost before') throw new Lost('x')
    if (now === 'no') throw new Error('changed first')
    did.set(key, ops)
    if (now === 'lost after') throw new Lost('x')
    return yes
  }
  return { keys, did, post }
}
const now = () => Promise.resolve(), steps = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve() }
afterEach(() => { vi.unstubAllGlobals() })

test('a double click sends it once', async () => {
  const m = mac([]), s = sender(m.post, now), [a, b] = [s.send(milk), s.send(milk)]
  expect(a).toBe(b); await a; expect(m.keys).toHaveLength(1)
  const f = sender(m.post, now), [c, d] = [f.send(done), f.send(later)] // the minute may have changed between the two clicks
  expect(c).toBe(d); expect(f.going(done)).toBe(c); await c; await steps(); expect(f.going(done)).toBeUndefined()
})
test('two different tasks are both sent, and the same words again later too', async () => {
  const m = mac([]), s = sender(m.post, now)
  await Promise.all([s.send(milk), s.send([{ op: 'create', fields: { title: 'eggs' } }])]); expect(m.did.size).toBe(2)
  await steps(); await s.send(milk); expect(m.did.size).toBe(3)
})
test('a second Enter right after the first was saved still makes one task', async () => {
  const m = mac([]); let rest = () => {}
  const s = sender(m.post, () => new Promise<void>(r => { rest = r }))
  await s.send(milk); await steps(); await s.send(milk); expect(m.did.size).toBe(1)
  rest(); await steps(); await s.send(milk); expect(m.did.size).toBe(2)
})
test('an answer that gets lost is asked for again under the same name, so nothing is done twice', async () => {
  const m = mac(['lost before', 'lost after', 'ok']), s = sender(m.post, now)
  expect(await s.send(milk)).toEqual(yes)
  expect([m.keys.length, new Set(m.keys).size, m.did.size]).toEqual([3, 1, 1])
})
test('when the Mac stays away it says so, and trying again later doesn’t make a second one', async () => {
  const m = mac(['lost after', 'lost before', 'lost before', 'lost before']), s = sender(m.post, now)
  await expect(s.send(milk)).rejects.toThrow(Lost); await steps()
  await s.send(milk); expect([new Set(m.keys).size, m.did.size, m.keys.length]).toEqual([1, 1, 5])
  await steps(); await s.send(milk); expect(m.did.size).toBe(2)
})
test('a change the Mac refuses isn’t sent again by itself', async () => {
  const m = mac(['no']), s = sender(m.post, now)
  await expect(s.send(done)).rejects.toThrow('changed first'); expect(m.keys).toHaveLength(1)
  await steps(); await s.send(done); expect(new Set(m.keys).size).toBe(2)
})
test('the name of a change is one the Mac accepts', async () => {
  const m = mac([]); await sender(m.post, now).send(milk); expect(m.keys[0]).toMatch(/^web-[\w-]{8,60}$/)
})
test('an answer that was cut off halfway counts as lost, a refusal keeps its reason', async () => {
  const says = (text: string, ok = true) => vi.stubGlobal('fetch', async () => ({ ok, text: async () => text }))
  says('{"undo":"t","id'); await expect(api('/x', {})).rejects.toThrow(Lost)
  says('{"error":"No"}', false); await expect(api('/x', {})).rejects.toThrow('No'); await expect(api('/x', {})).rejects.not.toThrow(Lost)
  says('oops', false); await expect(api('/x', {})).rejects.toThrow('That didn’t save')
  vi.stubGlobal('fetch', async () => { throw new TypeError('network') }); await expect(ask('/x')).rejects.toThrow(Lost)
})
