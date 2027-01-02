import { beforeEach, expect, test } from 'vitest'
import { elsewhere, general, lastPick, pageTabs, settle } from './home'
import { quickAdd } from './parse'
import type { Item, Tab } from './types'

const tab = (name: string, group: Tab['group'], area: Tab['area'], project = ''): Tab => ({ name, group, area, project })
const all: Tab[] = [
  tab('Swoop', 'software', 'Projects', 'Swoop'), tab('Planner', 'software', 'Projects', 'Planner'),
  tab('Weather Station', 'engineering', 'Projects', 'Weather Station'), tab('Cooling Laptop', 'engineering', 'Projects', 'Laptop Cooling Sleeve'),
  tab('Website and Resume', 'professional', 'Projects', 'Website and Resume'), tab('Internship Search', 'professional', 'Internships'),
  tab('Tutoring', 'tutoring', 'Tutoring'), tab('New Projects', 'new', 'Projects'), tab('AI Hub', 'new', 'Projects', 'AI Hub'),
  tab('Lifestyle', 'lifestyle', 'Lifestyle'), tab('Gym', 'lifestyle', 'Lifestyle', 'Gym'), tab('Other', 'rest', 'Personal'), tab('Information and Optimization', 'rest', 'Projects', 'Information and Optimization'),
]
const names = { courses: ['COMPSCI 150'], students: [], projects: ['Swoop', 'Planner', 'Weather Station', 'Laptop Cooling Sleeve', 'AI Hub', 'Website and Resume'] }
const on = (group: Tab['group']) => all.filter(t => t.group === group), now = new Date(2027, 0, 1, 20)
const typed = (text: string, group: Tab['group'], picked?: Tab) => { const [d] = quickAdd(text, now, names, {}); const s = settle(d, on(group), picked); return [s.area, s.project] }
const store: Record<string, string> = {}
beforeEach(() => { for (const k in store) delete store[k]; Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true }) })

test('a task typed on a page stays on that page', () => {
  expect(typed('buy shampoo', 'lifestyle')).toEqual(['Lifestyle', ''])
  expect(typed('a robot that folds socks', 'new')).toEqual(['Projects', ''])
  expect(typed('write a cover letter', 'professional')).toEqual(['Internships', ''])
  expect(typed('call the bank', 'rest')).toEqual(['Personal', ''])
  for (const g of new Set(all.map(t => t.group))) expect(elsewhere(settle(quickAdd('something plain', now, names, {})[0], on(g), lastPick(on(g))), on(g), all), g).toBe('')
})
test('a page where every section is a project uses the one he picked', () => {
  expect(general(on('software'))).toBeUndefined()
  expect(typed('fix the button', 'software', lastPick(on('software')))).toEqual(['Projects', 'Swoop'])
  store['add to software'] = 'Planner'
  expect(typed('fix the button', 'software', lastPick(on('software')))).toEqual(['Projects', 'Planner'])
  store['add to software'] = 'One that is gone'
  expect(lastPick(on('software')).name).toBe('Swoop')
})
test('a task that names a project goes to it, and the page says so when that’s on another page', () => {
  expect(typed('Swoop: fix the menu', 'software', on('software')[1])).toEqual(['Projects', 'Swoop'])
  expect(typed('order resin for Weather Station', 'software', on('software')[1])).toEqual(['Projects', 'Weather Station'])
  expect(elsewhere({ area: 'Projects', project: 'Weather Station' }, on('software'), all)).toBe('Weather Station')
  expect(elsewhere({ area: 'Projects', project: 'Swoop' }, on('software'), all)).toBe('')
  expect(elsewhere({ area: 'Classes', project: 'COMPSCI 150' }, on('software'), all)).toBe('COMPSCI 150')
})
test('School lists its classes, and a new one without a class is still schoolwork', () => {
  const t = pageTabs('school', { tabs: all, names: names as never }, [{ area: 'Classes', project: 'MUSIC 101' }, { area: 'Classes', project: 'School' }, { area: 'Projects', project: 'Swoop' }] as Item[])
  expect(t.map(x => x.name)).toEqual(['COMPSCI 150', 'MUSIC 101'])
  expect(settle({ area: 'Personal', project: '' }, t)).toEqual({ area: 'Classes', project: '' })
})
