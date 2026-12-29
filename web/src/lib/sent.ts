import { shortName, under, type Item, type Sent } from './types'

export const WHO: Record<Sent['to'], string> = { claude: 'Claude', swoop: 'Swoop' }
/** How it's going, after the name: “Claude needs you”. */
export const NOW: Record<Sent['state'], string> = { waiting: 'has it ready', working: 'is on it', asks: 'needs you', done: 'finished', failed: 'got stuck', stopped: 'stopped' }
export const busyWith = (s?: Sent) => s?.state === 'working' || s?.state === 'asks'
/** How many tasks can go to Claude in one message. The server has the same limit. */
export const MOST = 10
/** Tasks written as something to ask Claude for. "Tell Claude yes or no" isn't one: he has to answer it himself. */
export const forClaude = (i: Pick<Item, 'title' | 'next' | 'kind' | 'status'>) => {
  const words = `${shortName(i)}. ${under(i)}`
  return /\b(ask|tell|have|get|let)\s+claude\b|\bsend\b.{0,40}\bto\s+claude\b/i.test(words) && !/\bclaude\s+(yes|no|if|whether|when|which|what|where|who|how|your|know)\b|^\s*decide\b|\.\s+decide\b/i.test(words)
}
