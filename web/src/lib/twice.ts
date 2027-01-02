interface Spot { what: unknown; x: number; y: number; at: number }
/** Is this the second half of a double-click that no longer means anything? It is when the page changed under the mouse, and always on a check mark. */
export const stray = (last: Spot | null, now: Spot, check: boolean) => !!last && now.at - last.at < 400 && Math.hypot(now.x - last.x, now.y - last.y) < 6 && (check || now.what !== last.what)

/**
 * Makes a double-click do what a single one does. The first click often changes the page, and the second would land on whatever is there now:
 * the next task's check, or a button behind a sheet that just closed.
 */
export function oneClickEach() {
  let last: Spot | null = null, skip = false
  const spot = (e: MouseEvent): Spot => { const el = e.target as Element; return { what: el.closest?.('label') ?? el.closest?.('button,a,input,textarea,select,[role=dialog]') ?? el, x: e.clientX, y: e.clientY, at: e.timeStamp } }
  const drop = (e: Event) => { e.preventDefault(); e.stopPropagation() }
  // judged as the mouse goes down, once for the whole press: pressing a label also sends a click of its own to the box inside it
  const down = (e: PointerEvent) => { const now = spot(e); skip = stray(last, now, !!(now.what as Element).matches?.('.check')); if (skip) drop(e) }
  const click = (e: MouseEvent) => { if (!e.detail) return; if (skip) drop(e); else last = spot(e) } // no detail: pressed with the keyboard
  const typed = () => { last = null; skip = false } // a key in between means it wasn't one double-click
  addEventListener('pointerdown', down, true); addEventListener('click', click, true); addEventListener('keydown', typed, true)
  return () => { removeEventListener('pointerdown', down, true); removeEventListener('click', click, true); removeEventListener('keydown', typed, true) }
}
