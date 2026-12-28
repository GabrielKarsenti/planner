export const AREAS = ['Classes', 'Internships', 'Tutoring', 'Projects', 'Personal'] as const
export type Area = (typeof AREAS)[number]
export type Repeat = '' | 'Daily' | 'Weekdays' | 'Weekly' | 'Monthly'

export interface Item {
  id: string; kind: 'plan' | 'open'; title: string; status: string; area: Area; project: string
  day: string; time: string; minutes: number | null; size: string; due: string; repeat: Repeat
  next: string; chat: string; notes: string; path: string; done: string; source: string
  /** How long it really took, in minutes. `tookGuess` means that is an estimate too. `guessed` means `minutes` came from similar finished cards. */
  took: number | null; tookGuess: boolean; guessed: boolean
  /** When the note was last saved, in milliseconds. */
  saved?: number
  /** The project tab it sits under. Empty for class work, which has its own page. */
  tab: string
}
export interface Tab { name: string; group: 'software' | 'engineering' | 'rest' | 'school'; area: Area; project: string }
/** One chat in a section of Claude's sidebar. `asks` means Claude stopped to ask something. */
export interface Chat { id: string; title: string; tab: string; link: string; last: number; asks: boolean; note: string }
export interface Site { on: boolean; doing: string; checked: string; problem: string }
export interface RawEvent { id: string; title: string; start: string; end: string; allDay: boolean; calendar: string; free: boolean; declined: boolean; place: string }
export interface Cal { id: string; title: string; source: string; extra: boolean; color: string }
export interface Names { courses: string[]; projects: string[]; students: string[] }
export interface Settings { dayStart: number; dayEnd: number; calendars: Record<string, { show: boolean; busy: boolean }> }
export interface State { items: Item[]; calendar: { status: 'ok' | 'denied' | 'missing'; copied?: string; calendars: Cal[]; events: RawEvent[] }; settings: Settings; names: Names; vault: string; tabs: Tab[]; chats: Chat[]; order: Record<string, string[]>; school: { canvas: Site; gradescope: Site } }
export interface Ev { id: string; title: string; start: Date; end: Date; allDay: boolean; busy: boolean; area: Area; place: string; calendar: string }
export interface Draft { title: string; area: Area; project: string; day: string; time: string; minutes: number | null; due: string; repeat: Repeat; notes: string; picked: boolean }
export type Op = { op: 'create'; fields: Record<string, unknown> } | { op: 'update'; id: string; changes: Record<string, unknown>; notesWere?: string } | { op: 'finish' | 'delete'; id: string }

/** Open Work notes are named "Project - What it is". The project is shown beside the name, so the short name leaves it out. */
export const shortName = (i: { kind?: string; title: string }) => (i.kind === 'open' ? i.title.replace(/^[^-]{2,30} - (?=\S)/, '') : i.title)
