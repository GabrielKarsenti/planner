import type { Item, State } from './types'

export const COLUMNS = ['To do', 'In progress', 'Later', 'Tentative', 'Done'] as const
export type Column = (typeof COLUMNS)[number]

/** Open Work notes say "Needs me" where a planner task says "To do". They share the first column. */
export const columnOf = (i: Pick<Item, 'status'>): Column => (COLUMNS.includes(i.status as Column) ? (i.status as Column) : 'To do')
export const statusFor = (i: Pick<Item, 'kind'>, c: Column) => (c === 'To do' && i.kind === 'open' ? 'Needs me' : c)

/** Every card in a column. Cards the owner placed keep their order. A new one goes in ahead of the first card due later than it, or at the end without a deadline. Done shows the latest first. */
export function cardsIn(items: Item[], c: Column, order: State['order']): Item[] {
  const mine = items.filter(i => columnOf(i) === c)
  if (c === 'Done') return mine.sort((a, b) => b.done.localeCompare(a.done) || a.title.localeCompare(b.title))
  const at = new Map((order[c] ?? []).map((id, n) => [id, n])), out = mine.filter(i => at.has(i.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!)
  const late = (i: Item) => i.due || '9'
  for (const i of mine.filter(i => !at.has(i.id)).sort((a, b) => late(a).localeCompare(late(b)) || a.title.localeCompare(b.title))) {
    const n = i.due ? out.findIndex(x => late(x) > i.due) : -1
    out.splice(n < 0 ? out.length : n, 0, i)
  }
  return out
}

/** The column's new order after a card lands between two cards. Cards hidden by the open tab keep their places. */
export function placeBetween(column: string[], id: string, before?: string, after?: string): string[] {
  const rest = column.filter(x => x !== id), b = before ? rest.indexOf(before) : -1, a = after ? rest.indexOf(after) : -1
  const n = b >= 0 ? b : a >= 0 ? a + 1 : rest.length
  return [...rest.slice(0, n), id, ...rest.slice(n)]
}
