import * as Popover from '@radix-ui/react-popover'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { usePlanner } from '../store'

type Site = 'canvas' | 'gradescope'
const SITES: [Site, string][] = [['canvas', 'Canvas'], ['gradescope', 'Gradescope']]
const ago = (t: string) => { const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }

/** What Canvas and Gradescope are doing. Once he has signed in, both are checked every hour without a click. */
export function SchoolSync() {
  const p = usePlanner(), s = p.state.school, has = p.state.has
  if (has?.app === false) return <div className="sync"><span className="site">Canvas and Gradescope need the Planner app on this Mac</span></div>
  return (
    <div className="sync">
      {SITES.map(([id, name]) => { const x = s[id], wait = x.doing.startsWith('Waiting'), stuck = x.problem === 'needs sign-in'
        if (x.doing) return <span key={id} className="site"><RefreshCw size={13} className="spin" />{wait ? `Waiting for you in the ${name} window` : `Checking ${name}`}</span>
        if (!x.on && id === 'canvas' && has?.canvas === false) return <span key={id} className="site">Add your Canvas address in Settings</span>
        if (!x.on) return <button key={id} className="btn" onClick={() => p.school(id, 'sign in')}>Sign in to {name}</button>
        return <span key={id} className="site">
          <SiteMenu id={id} name={name} said={stuck ? 'Signed out' : x.checked ? ago(x.checked) : 'Not checked yet'} />
          {stuck && <button className="btn" onClick={() => p.school(id, 'sign in')}>Sign in</button>}
        </span>
      })}
      {SITES.some(([id]) => s[id].on) && <button className="sq" aria-label="Check for new assignments now" title="Check now" disabled={SITES.some(([id]) => s[id].doing)} onClick={() => SITES.forEach(([id]) => s[id].on && p.school(id, 'check'))}><RefreshCw size={14} /></button>}
    </div>
  )
}

function SiteMenu({ id, name, said }: { id: Site; name: string; said: string }) {
  const p = usePlanner(), x = p.state.school[id], [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="site-name" data-late={!!x.problem || undefined}>{name} <small>{said}</small></Popover.Trigger>
      <Popover.Portal><Popover.Content className="pop site-pop" align="end" sideOffset={6}>
        <h2>{name}</h2>
        <p className="hint">{x.problem === 'needs sign-in' ? `${name} signed the planner out. Sign in again to keep new assignments coming.` : x.problem || 'New assignments and changed due dates come in every hour while the planner is running. Work you hand in is marked done.'}</p>
        <button className="btn plain" onClick={() => { p.school(id, 'stop'); setOpen(false) }}>Stop importing</button>
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  )
}
