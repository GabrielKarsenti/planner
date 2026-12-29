/** "5 min ago", "3 h ago", "Yesterday", "4 days ago", then weeks and months. */
export function ago(then: number, now: number) {
  const min = Math.max(0, Math.floor((now - then) / 60000)), day = (t: number) => { const d = new Date(t); return Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 864e5) }, days = day(now) - day(then)
  if (min < 1) return 'Just now'
  if (min < 60) return `${min} min ago`
  if (days < 1) return `${Math.floor(min / 60)} h ago`
  if (days === 1) return 'Yesterday'
  const [n, unit] = days < 14 ? [days, 'day'] : days < 60 ? [Math.floor(days / 7), 'week'] : [Math.floor(days / 30), 'month']
  return `${n} ${unit}s ago`
}
