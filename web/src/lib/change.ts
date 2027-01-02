import { gap, isDate, plus } from './dates'
import { following } from './repeat'
import type { Item } from './types'

/**
 * A task the way the Mac leaves it after a change, so the website and the iPhone can show it at once.
 * These follow `update` and `finish` in server.py, and test_same.py checks that they agree.
 */
export function updated(i: Item, changes: Partial<Item>, today: string): Item {
  const c = { ...changes }, waiting = i.status === 'Later' || i.status === 'Tentative'
  if (!('status' in c) && waiting && isDate(c.day ?? '')) c.status = i.kind === 'open' ? 'Needs me' : 'To do' // giving a waiting task a day is a decision to do it
  if ((c.status ?? i.status) === 'Tentative') Object.assign(c, { day: '', time: '', accepted: '' }) // and a tentative one is never on the calendar
  const next: Item = { ...i, ...c }
  if (!isDate(next.day) || !next.time) next.accepted = ''
  if ('minutes' in c) next.guessed = false
  if ('took' in c) next.tookGuess = false
  if ('status' in c) { next.done = c.status === 'Done' ? c.done || today : ''; next.ended = (c.status === 'Done' && c.ended) || '' }
  if (next.status === 'Done' && next.guessed) { next.minutes = null; next.guessed = false } // a guess is only for what's still to do
  return next
}

/** Done. A repeating task gets a line about this round and moves on to its next day. */
export function finished(i: Item, at: { done: string; ended: string; took?: number }, today: string): Item {
  const minutes = i.guessed ? null : i.minutes, { done, ended, took } = at
  if (i.status === 'Done') return i
  if (i.kind === 'open' || !i.repeat) return { ...i, minutes, status: 'Done', done, ended, ...(took && { took, tookGuess: false }) }
  const day = following(i, done, ended, today)
  return { ...i, status: 'To do', day, log: [{ done, ended, took: took ?? minutes ?? 30 }, ...(i.log ?? [])], ...(i.due && { due: plus(i.due, gap(isDate(i.day) ? i.day : today, day)) }) }
}
