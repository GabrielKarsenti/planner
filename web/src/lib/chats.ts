import type { Area, Chat, Item, State } from './types'

/** "5 min ago", "3 h ago", "Yesterday", "4 days ago", then weeks and months. */
export function ago(then: number, now: number) {
  const min = Math.max(0, Math.floor((now - then) / 60000)), day = (t: number) => { const d = new Date(t); return Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 864e5) }, days = day(now) - day(then)
  if (min < 1) return 'Just now'
  if (min < 60) return `${min} min ago`
  if (days < 1) return `${Math.floor(min / 60)} h ago`
  if (days === 1) return 'Yesterday'
  const [n, unit] = days < 14 ? [days, 'day'] : days < 60 ? [Math.floor(days / 7), 'week'] : [Math.floor(days / 30), 'month']
  return `${n} ${unit}s ago`
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
/** The class a School chat names in its title, such as "MATH 120 homework". */
export const classOf = (c: Pick<Chat, 'title'>, classes: string[]) => classes.find(n => squash(c.title).includes(squash(n))) ?? ''

/** Where a card made from a chat belongs: the same class or project as the chat's section in Claude. */
export function chatPlace(c: Chat, s: Pick<State, 'tabs' | 'names'>): { area: Area; project: string } {
  if (c.tab === 'School') return { area: 'Classes', project: classOf(c, s.names.courses) }
  const t = s.tabs.find(t => t.name === c.tab)
  return { area: t?.area ?? 'Personal', project: t?.project ?? '' }
}

/** Chats that need a card. A chat stays off the list while it has an open card. Once the card is done, it comes back only if
 *  the chat is waiting on him, or was used again after the finish day and after the card was last saved. */
export function loose(chats: Chat[], items: Item[]) {
  const until = new Map<string, number>()
  for (const i of items) if (i.chat) until.set(i.chat, Math.max(until.get(i.chat) ?? 0, i.status !== 'Done' ? Infinity : Math.max(i.saved ?? 0, i.done ? new Date(`${i.done}T23:59:59`).getTime() : 0)))
  return chats.filter(c => { const t = until.get(c.link); return t === undefined || (t !== Infinity && (c.asks || c.last > t)) })
}
