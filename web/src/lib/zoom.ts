import { useSyncExternalStore } from 'react'

/** How many hours of things fit down the screen when nothing is zoomed. */
export const WHOLE = 9
/** How many hours fit now. Pinching changes it; 0 stands for all of them. */
export const LEAST = 3
export const shownHours = (saved: number, whole: number) => (!saved ? whole : Math.min(whole, Math.max(Math.min(LEAST, whole), saved)))
/** Fingers moving apart send a negative number, which shows fewer hours. A mouse wheel sends far bigger steps, so they are capped. */
export function pinch(hours: number, delta: number, whole: number) {
  return shownHours(hours * Math.exp(Math.max(-25, Math.min(25, delta)) * 0.01), whole)
}
/** What to remember: a view that shows everything stays that way on a longer day. */
export const toSave = (hours: number, whole: number) => (hours >= whole - 0.01 ? 0 : Math.round(hours * 100) / 100)
/** The buttons' stops, from the whole day down to 3 hours. */
export function stop(hours: number, whole: number, way: 1 | -1) {
  const stops = [LEAST, 4, 6, 8, 12, whole].filter((h, i, a) => h <= whole && a.indexOf(h) === i).sort((a, b) => a - b)
  return way < 0 ? stops.filter(h => h < hours - 0.1).at(-1) ?? stops[0] : stops.find(h => h > hours + 0.1) ?? whole
}
/** Where to scroll so what's under the fingers stays under them. */
export const keepPlace = (minute: number, from: number, hour: number, y: number) => ((minute - from) / 60) * hour - y

// Kept outside the page's own state, so pinching redraws the calendar and not every list beside it.
const KEY = 'calendarHours', hear = new Set<() => void>()
let zoom = typeof localStorage === 'undefined' ? 0 : +(localStorage[KEY] ?? 0) || 0
export const setZoom = (hours: number) => { if (hours === zoom) return; zoom = hours; localStorage[KEY] = hours; hear.forEach(f => f()) }
export const useZoom = () => useSyncExternalStore(f => { hear.add(f); return () => hear.delete(f) }, () => zoom)
