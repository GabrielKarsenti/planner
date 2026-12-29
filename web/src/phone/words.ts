import { clock, dayLabel, dueLabel, isDate, iso, short } from '../lib/dates'
import { quickAdd } from '../lib/parse'
import type { Names } from '../lib/types'

/** Reads typed plans the way the Mac's own box does. Only the app loads this, because the date reader is big for a widget. */
Object.assign(globalThis, {
  drafts: (text: string, names: string, day: string, ms: number) => {
    const ref = new Date(ms), today = iso(ref)
    return JSON.stringify(quickAdd(text, ref, JSON.parse(names) as Names, day ? { day } : {}).map(({ picked: _, ...fields }) => ({
      fields, title: fields.title, about: [fields.project || (fields.area === 'Personal' ? '' : fields.area), isDate(fields.day) ? dayLabel(fields.day, today) : fields.day, fields.time && clock(fields.time), fields.minutes && short(fields.minutes), fields.due && dueLabel(fields.due, today), fields.repeat].filter(Boolean),
    })))
  },
})
