export const AREAS = ['Classes', 'Internships', 'Tutoring', 'Projects', 'Lifestyle', 'Personal'] as const
export type Area = (typeof AREAS)[number]
export type Repeat = '' | 'Daily' | 'Every 3 days' | 'Weekdays' | 'Weekly' | 'Monthly'
export const EVERY: Record<Exclude<Repeat, ''>, string> = { Daily: 'Every day', 'Every 3 days': 'Every 3 days', Weekdays: 'Every weekday', Weekly: 'Every week', Monthly: 'Every month' }

export interface Item {
  id: string; kind: 'plan' | 'open'; title: string; status: string; area: Area; project: string
  day: string; time: string; minutes: number | null; size: string; due: string; repeat: Repeat
  /** A monthly plan for the 29th, 30th or 31st, which is on the last day of a shorter month. */
  monthDay?: number | null
  next: string; chat: string; notes: string; path: string; done: string; source: string
  /** How long it really took, in minutes. `tookGuess` means that is an estimate too. `guessed` means `minutes` came from similar finished cards. */
  took: number | null; tookGuess: boolean; guessed: boolean
  /** The time of day it was finished, when the planner knows it. `done` is the day. */
  ended?: string
  /** Earlier rounds of a repeating plan, newest first. They are lines in its note. */
  log?: Round[]
  /** “yes” once he accepts its day and time. Only then does it go on the real calendar. */
  accepted: '' | 'yes'
  /** How much it matters, 1 to 5, says the model built into the Mac. */
  matters?: number
  /** When the note was last saved, in milliseconds. */
  saved?: number
  /** The project tab it sits under. Empty for class work, which has its own page. */
  tab: string
}
/** One finished round of a repeating plan. */
export interface Round { done: string; ended: string; took: number }
export interface Tab { name: string; group: 'software' | 'engineering' | 'professional' | 'tutoring' | 'new' | 'lifestyle' | 'rest' | 'school'; area: Area; project: string }
/** One chat in a section of Claude's sidebar. `asks` means Claude stopped to ask something. */
export interface Chat { id: string; title: string; tab: string; link: string; last: number; asks: boolean; note: string }
/** A task Claude or Swoop has. `asks` means it stopped to ask something, which `note` says. */
export interface Sent { to: 'claude' | 'swoop'; state: 'waiting' | 'working' | 'asks' | 'done' | 'failed' | 'stopped'; note: string; place: string; at: number }
export interface Site { on: boolean; doing: string; checked: string; problem: string }
export type Reply = 'yes' | 'no' | 'maybe'
export interface RawEvent { id: string; title: string; start: string; end: string; allDay: boolean; calendar: string; free: boolean; declined: boolean; place: string; /** He may change it. */ can?: boolean; /** The calendar's lasting name for it. Every day of a repeating one has the same. */ ext?: string; /** His answer to an invitation, and whether he can change it here. */ reply?: Reply | 'none' | ''; canReply?: boolean; repeats?: boolean; guests?: number }
export interface Cal { id: string; title: string; source: string; extra: boolean; color: string; writable?: boolean }
export interface Names { courses: string[]; projects: string[]; students: string[]; past?: string[]; lifestyle?: string[] }
export interface Settings { dayStart: number; dayEnd: number; calendars: Record<string, { show: boolean; busy: boolean }>; /** The calendar plans are copied to: empty for the main Google one, or 'off'. */ google?: string; /** The school's Canvas address. */ canvas?: string; /** False for a page that stays hidden. */ pages?: Record<string, boolean> }
/** The optional parts on this Mac. Without the list, everything shows. */
export interface Has { app: boolean; voice: boolean; swoop: boolean; claude: boolean; obsidian: boolean; canvas: boolean }
export interface State { has?: Has; items: Item[]; /** Notes the planner can't read, or only partly, and why. */ unread?: { id: string; why: string }[]; /** By project, class or calendar. `own` means he picked it. */ colors: Record<string, { color: string; own: boolean }>; calendar: { status: 'ok' | 'denied' | 'missing'; copied?: string; calendars: Cal[]; events: RawEvent[] }; settings: Settings; names: Names; vault: string; tabs: Tab[]; chats: Chat[]; sent: Record<string, Sent>; order: Record<string, string[]>; school: { canvas: Site; gradescope: Site }; google?: { calendar: string; problem: string }; /** What moved forward by itself this morning. */ organized?: { day: string; moved: { id: string; title: string; from: string; to: string }[]; undo: string }; /** What the model on this Mac saw him finish, and what it isn't sure of. */ noticed?: { items: { id: string; title: string; why: string; how: 'checked' | 'added' }[]; undo: string; maybe: { id: string; title: string; why: string; done: string; ended: string }[] } }
export interface Ev { id: string; title: string; start: Date; end: Date; allDay: boolean; busy: boolean; area: Area; /** Whose color it wears: a project, a class or its calendar, or `key` when he picked one just for it. */ hue: string; key: string; /** He said no to it, so it's crossed out and takes no time. */ declined?: boolean; reply?: Reply | 'none' | ''; canReply?: boolean; place: string; calendar: string; can?: boolean; repeats?: boolean; guests?: number; /** The calendar's own id. */ home?: string }
export interface Draft { title: string; area: Area; project: string; day: string; time: string; minutes: number | null; due: string; repeat: Repeat; notes: string; picked: boolean }
export type Op = { op: 'create'; fields: Record<string, unknown> } | { op: 'update'; id: string; changes: Record<string, unknown>; notesWere?: string; /** How it read on the page. If that's not how it reads now, the Mac leaves it alone. */ was?: Record<string, unknown> } | { op: 'delete'; id: string } | { op: 'finish'; id: string; was?: Record<string, unknown>; done?: string; ended?: string }
  /** Corrects a finished round of a repeating plan. `was` is how it reads now. */
  | { op: 'session'; id: string; was: Round; done?: string; ended?: string; took?: number }

/** Open Work notes are named "Project - What it is". The project is shown beside the name, so the topic leaves it out. */
export const topic = (i: { title: string }) => i.title.replace(/^[^-]{2,30} - (?=\S)/, '')
type Named = { kind?: string; title: string; next?: string; status?: string }
/** What a card is called. An open Open Work note goes by what there is to do, and by its topic once that's done. */
export const shortName = (i: Named) => (i.kind !== 'open' ? i.title : i.next && i.status !== 'Done' ? i.next.replace(/\.$/, '') : topic(i))
/** The smaller line under the name: the note's topic, or the question a chat asked. */
export const under = (i: Named) => (i.status === 'Done' || !i.next ? '' : i.kind === 'open' ? topic(i) : i.next)
