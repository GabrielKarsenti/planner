import * as Popover from '@radix-ui/react-popover'
import { Palette, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { usePlanner } from '../store'

const GROUPS = [['school', 'Classes'], ['software', 'Software Projects'], ['engineering', 'Engineering Projects'], ['professional', 'Professional'], ['more', 'Everything else'], ['calendars', 'Calendars']] as const
const SWATCHES = ['#d9553f', '#ff9595', '#c86a0a', '#f2a548', '#d7b43b', '#948900', '#b3c24f', '#699704', '#85cd75', '#0aa052', '#4cd39f', '#119c84', '#11d2c7', '#0394ba', '#5ac3fe', '#0b8be3', '#8eb8fe', '#647beb', '#aeadfd', '#916cdf', '#d09efc', '#b25ec5', '#fd8fba', '#d75072']

/** Every project, class and calendar with its color. Click one to change it. */
export function ColorsMenu() {
  const p = usePlanner(), { colors, tabs, calendar } = p.state, [open, setOpen] = useState('')
  const cals = new Set([...calendar.calendars.map(c => c.title), 'Other events']), group = new Map(tabs.map(t => [t.name, t.group]))
  const under = (n: string) => { const g = group.get(n); return g ? (['software', 'engineering', 'professional'].includes(g) ? g : 'more') : cals.has(n) ? 'calendars' : 'school' }
  const names = Object.keys(colors).filter(n => !n.startsWith('event:')) // an event's own color is changed from its right-click menu
  return (
    <Popover.Root onOpenChange={() => setOpen('')}>
      <Popover.Trigger className="sq" aria-label="Project colors" title="Project colors"><Palette size={16} /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="pop settings colors" align="end" sideOffset={8}>
          {GROUPS.map(([g, title]) => { const list = names.filter(n => under(n) === g).sort((a, b) => a.localeCompare(b)); return list.length > 0 && (
            <section key={g} aria-label={title}><h2>{title}</h2>
              {list.map(n => <div key={n}>
                <button className="color-row" aria-expanded={open === n} onClick={() => setOpen(open === n ? '' : n)}><i className="swatch" data-p={n} /><span>{n}</span></button>
                {open === n && <Pick name={n} color={colors[n].color} own={colors[n].own} save={c => p.saveSettings({ colors: { [n]: c } })} />}
              </div>)}
            </section>) })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function Pick({ name, color, own, back = 'Original', save }: { name: string; color: string; own: boolean; back?: string; save: (c: string) => void }) {
  const any = useRef<HTMLInputElement>(null), latest = useRef(save); latest.current = save
  useEffect(() => { // React's own change event fires at every step inside the Mac's color window, so this waits for the last one
    const el = any.current!, done = () => latest.current(el.value)
    el.addEventListener('change', done)
    return () => el.removeEventListener('change', done)
  }, [])
  useEffect(() => { any.current!.value = color }, [color])
  return (
    <div className="picks" role="group" aria-label={`Color for ${name}`}>
      {SWATCHES.map(c => <button key={c} className="swatch" style={{ background: c }} aria-label={c} aria-pressed={c === color} onClick={() => save(c)} />)}
      <label className="btn plain">Any color<input ref={any} type="color" defaultValue={color} /></label>
      {own && <button className="btn plain" onClick={() => save('')}><RotateCcw size={13} />{back}</button>}
    </div>
  )
}
