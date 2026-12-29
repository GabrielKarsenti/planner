import { describe, expect, it } from 'vitest'
import { eventHue, hueOf, paint } from './color'
import { monthAfter, monthDays } from './dates'
import type { Names, Tab } from './types'
import { keepPlace, pinch, shownHours, stop, toSave } from './zoom'

describe('zoom', () => {
  it('goes from the whole day to 3 hours and back, and no further', () => {
    let h = shownHours(0, 15)
    expect(h).toBe(15)
    for (let i = 0; i < 200; i++) h = pinch(h, -5, 15) // fingers apart
    expect(h).toBe(3)
    for (let i = 0; i < 200; i++) h = pinch(h, 5, 15)
    expect(h).toBe(15)
    expect(toSave(h, 15)).toBe(0) // still the whole day when a later day is longer
    expect(shownHours(0, 17)).toBe(17)
  })
  it('caps a mouse wheel, which sends far bigger steps', () => expect(pinch(10, -400, 15)).toBeCloseTo(7.79, 1))
  it('steps with the buttons', () => {
    expect([15, 12, 5.2, 3].map(h => stop(h, 15, -1))).toEqual([12, 8, 4, 3])
    expect([3, 5.2, 12, 15].map(h => stop(h, 15, 1))).toEqual([4, 6, 15, 15])
  })
  it('keeps the time under the fingers where it was', () => {
    const from = 480, y = 200, minute = from + ((100 + y) / 50) * 60 // scrolled 100, 50 px an hour
    const top = keepPlace(minute, from, 120, y)
    expect(from + ((top + y) / 120) * 60).toBe(minute)
  })
})

describe('months', () => {
  it('covers whole weeks', () => {
    const d = monthDays('2026-12-29')
    expect([d[0], d.at(-1), d.length]).toEqual(['2026-11-29', '2027-01-02', 35])
    expect(monthDays('2026-02-10').length).toBe(28)
    expect(monthDays('2027-05-01').length).toBe(42)
  })
  it('steps over short months and new years', () => expect([monthAfter('2026-12-31', 1), monthAfter('2027-03-31', -1), monthAfter('2027-01-05', -1)]).toEqual(['2027-01-01', '2027-02-01', '2026-12-01']))
})

describe('colors', () => {
  const tab = (name: string, group: Tab['group'], area: Tab['area'], project = ''): Tab => ({ name, group, area, project })
  const tabs = [tab('Cooling Laptop', 'engineering', 'Projects', 'Laptop Cooling Sleeve'), tab('Swoop', 'software', 'Projects', 'Swoop'), tab('New Projects', 'new', 'Projects'), tab('Internship Search', 'professional', 'Internships'), tab('Tutoring', 'tutoring', 'Tutoring'), tab('Lifestyle', 'lifestyle', 'Lifestyle'), tab('Gym', 'lifestyle', 'Lifestyle', 'Gym'), tab('Other', 'rest', 'Personal')]
  const names: Names = { courses: ['COMPSCI 150'], past: ['ENGR 110'], projects: [], students: ['Jordan'] }
  it('gives a task its class or its project', () => {
    expect(hueOf({ area: 'Classes', project: 'ENGR 110' })).toBe('ENGR 110')
    expect(hueOf({ area: 'Classes', project: '' })).toBe('Classes')
    expect(hueOf({ area: 'Projects', project: 'Obsidian', tab: 'Information and Optimization' })).toBe('Information and Optimization')
    expect(hueOf({ area: 'Projects', project: 'Laptop Cooling Sleeve' }, tabs)).toBe('Cooling Laptop')
    expect(hueOf({ area: 'Internships', project: 'LinkedIn' }, tabs)).toBe('Internship Search')
    expect(hueOf({ area: 'Personal', project: '' }, tabs)).toBe('Other')
  })
  it('gives an event its class, its project, or its calendar', () => {
    const of = (title: string, cal = 'me@x.com', area: Tab['area'] = 'Personal') => eventHue(title, cal, area, names, tabs)
    expect(of('ENGR 110 Meeting')).toBe('ENGR 110')
    expect(of('Swoop launch')).toBe('Swoop')
    expect(of('Swooping by')).toBe('Other events')
    expect(of('Jordan SAT', 'me@x.com', 'Tutoring')).toBe('Tutoring')
    expect(of('Gym', 'me@x.com', 'Lifestyle')).toBe('Gym')
    expect(of('Club Tennis', 'me@x.com', 'Lifestyle')).toBe('Lifestyle')
    expect(of('All Hands', 'Motorsport')).toBe('Motorsport')
    expect(of('Dinner')).toBe('Other events')
  })
  it('writes safe rules', () => {
    expect(paint({ 'A "b"': { color: '#112233', own: false }, bad: { color: 'red}', own: true } })).toBe('[data-p="A \\22 b\\22 "]{--c:#112233}')
  })
})
