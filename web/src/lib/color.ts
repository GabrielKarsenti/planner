import type { Area, Item, Names, State, Tab } from './types'

/** Whose color a task wears: its class, or the project it belongs to in the sidebar. */
export function hueOf(i: Pick<Item, 'area' | 'project'> & { tab?: string }, tabs: Tab[] = []): string {
  if (i.area === 'Classes') return i.project || 'Classes'
  return i.tab || tabs.find(t => i.project && (t.project === i.project || t.name === i.project))?.name || tabs.find(t => t.area === i.area && !t.project && t.group !== 'new')?.name || i.project || i.area
}

const made = new Map<string, RegExp>()
const words = (s: string) => { let r = made.get(s); if (!r) made.set(s, r = new RegExp(`(^|[^\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu')); return r }
/** An event goes by the class or project it names. Anything else has its calendar's color. */
export function eventHue(title: string, calendar: string, area: Area, n: Names, tabs: Tab[]): string {
  const text = `${title} ${calendar}`, code = [...n.courses, ...(n.past ?? [])].find(c => text.toUpperCase().includes(c))
  if (code) return code
  const named = tabs.filter(t => !['rest', 'new', 'tutoring'].includes(t.group)).find(t => [t.name, t.project].some(x => x && words(x).test(title)))
  if (named) return named.name
  const first = (a: Area) => tabs.find(t => t.area === a && !t.project)?.name
  if (area === 'Tutoring') return first('Tutoring') ?? 'Tutoring'
  if (area === 'Lifestyle') return (/\b(gym|workout)\b/i.test(text) && tabs.find(t => t.name === 'Gym')?.name) || (first('Lifestyle') ?? 'Lifestyle')
  if (area === 'Internships') return first('Internships') ?? 'Internships'
  if (!calendar.includes('@')) return calendar
  return area === 'Classes' ? 'Classes' : 'Other events'
}

/** One rule per name. The style sheet works out the light, dark, text and edge shades from it. */
export const paint = (colors: State['colors']) => Object.entries(colors).filter(([, c]) => /^#[0-9a-f]{6}$/i.test(c.color)).map(([n, c]) => `[data-p="${n.replace(/["\\\n]/g, x => `\\${x.charCodeAt(0).toString(16)} `)}"]{--c:${c.color}}`).join('\n')
