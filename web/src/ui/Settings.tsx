import * as Popover from '@radix-ui/react-popover'
import { formatDistanceToNow } from 'date-fns'
import { Settings2 } from 'lucide-react'
import { useState } from 'react'
import { calendarChoice } from '../lib/busy'
import { hourName } from '../lib/dates'
import { usePlanner } from '../store'
import { PAGES } from './Top'

const THEMES = ['Same as Mac', 'Light', 'Dark']
export function applyTheme(t = localStorage.theme ?? THEMES[0]) { localStorage.theme = t; document.documentElement.style.colorScheme = t === 'Light' ? 'light' : t === 'Dark' ? 'dark' : '' }

export function SettingsMenu() {
  const [theme, setTheme] = useState<string>(() => localStorage.theme ?? THEMES[0]), { state, saveSettings } = usePlanner(), { settings: s, calendar: c } = state
  const set = (id: string, v: { show: boolean; busy: boolean }) => saveSettings({ calendars: { [id]: v } })
  return (
    <Popover.Root>
      <Popover.Trigger className="sq" aria-label="Calendars and hours"><Settings2 size={16} /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="pop settings" align="end" sideOffset={8}>
          <h2>Look</h2>
          <div className="seg" role="group" aria-label="Look">{THEMES.map(t => <button key={t} aria-pressed={t === theme} onClick={() => { setTheme(t); applyTheme(t) }}>{t}</button>)}</div>
          <h2>Your day</h2>
          <div className="hours">
            <label>Starts at <select value={s.dayStart} onChange={e => saveSettings({ dayStart: +e.target.value })}>{[5, 6, 7, 8, 9, 10, 11].map(h => <option key={h} value={h}>{hourName(h)}</option>)}</select></label>
            <label>Ends at <select value={s.dayEnd} onChange={e => saveSettings({ dayEnd: +e.target.value })}>{[18, 19, 20, 21, 22, 23, 24].map(h => <option key={h} value={h}>{hourName(h)}</option>)}</select></label>
          </div>
          <h2>Pages</h2>
          <div className="pages-on">{PAGES.filter(([v]) => v !== 'week').map(([v, name]) => <label key={v}><input type="checkbox" checked={s.pages?.[v] !== false} onChange={e => saveSettings({ pages: { [v]: e.target.checked } })} />{name}</label>)}</div>
          <h2>School</h2>
          <label className="canvas-at">Canvas address <input type="text" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="canvas.yourschool.edu" defaultValue={(s.canvas ?? '').replace('https://', '')} onBlur={e => { const v = e.target.value.trim(); if (v !== (s.canvas ?? '').replace('https://', '')) saveSettings({ canvas: v }) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /></label>
          <h2>Calendars</h2>
          {c.status !== 'ok' && <p className="hint">{c.status === 'denied' ? 'The Mac didn’t give Planner access to your calendars. Turn it on in System Settings, under Privacy & Security, then Calendars.' : state.has?.app === false ? 'Your calendars need the Planner app on this Mac. Run setup.sh in the planner’s folder to build it.' : 'Your calendars haven’t been read yet. Close the planner and double-click Start Planner to read them.'}</p>}
          {c.calendars.length > 0 && <table><thead><tr><th scope="col">Name</th><th scope="col">Show</th><th scope="col">Busy</th></tr></thead><tbody>
            {c.calendars.map(k => { const v = calendarChoice(k, s); return (
              <tr key={k.id}><th scope="row"><i className="dot" style={{ background: k.color }} /><span>{k.title}<small>{k.source === 'Subscribed Calendars' ? 'Subscribed' : k.source}</small></span></th>
                <td><input type="checkbox" aria-label={`Show ${k.title}`} checked={v.show} onChange={e => set(k.id, { show: e.target.checked, busy: v.busy && e.target.checked })} /></td>
                <td><input type="checkbox" aria-label={`${k.title} makes a day busy`} checked={v.busy && v.show} disabled={!v.show} onChange={e => set(k.id, { ...v, busy: e.target.checked })} /></td></tr>) })}
          </tbody></table>}
          {state.google && <><label className="to-google">Save my plans to <select value={s.google === 'off' ? 'off' : state.google.calendar} onChange={e => saveSettings({ google: e.target.value })}>{!state.google.calendar && s.google !== 'off' && <option value="">Choose a calendar</option>}{c.calendars.filter(k => k.writable).map(k => <option key={k.id} value={k.id}>{k.title}{k.title.includes('@') ? '' : ` (${k.source})`}</option>)}<option value="off">No calendar</option></select></label>
            {state.google.problem && <p className="hint" data-late>{state.google.problem}. The planner tries again every minute.</p>}</>}
          {c.copied && <p className="hint">Calendars were read {formatDistanceToNow(new Date(c.copied), { addSuffix: true })}. Tasks you accept are saved to your calendar at their time, and events you move or edit here change there too.</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
