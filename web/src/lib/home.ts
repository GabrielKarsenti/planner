import type { Draft, Item, State, Tab } from './types'

type Place = Pick<Draft, 'area' | 'project'>
const fits = (t: Tab, d: Place) => t.area === d.area && t.project === d.project

/** The sections on a page: its classes, or its projects. */
export function pageTabs(group: Tab['group'], state: Pick<State, 'tabs' | 'names'>, items: Item[]): Tab[] {
  if (group !== 'school') return state.tabs.filter(t => t.group === group)
  const classes = [...new Set([...state.names.courses, ...items.filter(i => i.area === 'Classes' && i.project !== 'School').map(i => i.project).filter(Boolean)])].sort()
  return classes.map(c => ({ name: c, group: 'school', area: 'Classes', project: c }))
}

/** The page's own general section, for a task that names no project: Lifestyle, New Projects, Internship Search. Software and Engineering have none. */
export const general = (among: Tab[]) => among.find(t => !t.project)
/** The project he last picked for a task on a page that has no general section. */
export const lastPick = (among: Tab[]) => among.find(t => t.name === localStorage[`add to ${t.group}`]) ?? among[0]

/**
 * Where a task typed on a page with several sections goes. One that names a project goes to that project, even on another page.
 * Any other stays on the page it was typed on: in its general section, or in the project picked beside the words.
 */
export function settle<T extends Place>(d: T, among: Tab[], picked?: Tab): T {
  if (d.project || among.some(t => fits(t, d))) return d
  const t = among[0]?.group === 'school' ? { area: 'Classes' as const, project: '' } : general(among) ?? picked ?? among[0]
  return t ? { ...d, area: t.area, project: t.project } : d
}

/** The name of the section a task goes to, when that isn't on this page. */
export const elsewhere = (d: Place, among: Tab[], all: Tab[]) => (among.some(t => fits(t, d)) || (among[0]?.group === 'school' && d.area === 'Classes') ? '' : all.find(t => fits(t, d))?.name ?? (d.project || d.area))
