import type { Sent } from './types'

export const WHO: Record<Sent['to'], string> = { claude: 'Claude', swoop: 'Swoop' }
/** How it's going, after the name: “Claude needs you”. */
export const NOW: Record<Sent['state'], string> = { waiting: 'has it ready', working: 'is on it', asks: 'needs you', done: 'finished', failed: 'got stuck', stopped: 'stopped' }
export const busyWith = (s?: Sent) => s?.state === 'working' || s?.state === 'asks'
