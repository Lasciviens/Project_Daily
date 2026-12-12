// iPhone calendars in the app, P5 (docs/features/icloud-import.md §5, §7): the pure rules of the Settings card and the
// series sheet. The function's answers and the marks are input (they enter here): every field is checked against its
// shape, a row that fails is dropped, and nothing here ever holds an address. Checked by
// scripts/verify-icloud-import-card.cjs against this module.

import { isNoticeUuid } from '../../notifications/notificationKinds'
import { isIsoDay, MAX_REPEAT_COUNT, MAX_REPEAT_INTERVAL, nextOccurrences } from '../../daily/recurrence'
import type { TimeBlockCategory } from '../../daily/types'
import { AREA_KEYS, type AreaKey } from '../areas/calendarAreas'
import { IMPORT_SKIPS, IMPORT_UNSUPPORTED, type ImportRule, type ImportSkip } from './icloudImportRules'

/** The categories a calendar's events may come in as (220's check). */
export const IMPORT_CATEGORIES: readonly TimeBlockCategory[] = ['daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other']

/** At most this many calendars come in (220's guard; the function's `max`). */
export const IMPORT_MAX_PICKED = 10

/** The words a series' row and its sheet use when the app can't follow its repeat (221's notice says the same). */
export const SERIES_UNSUPPORTED_TEXT = 'The app can’t follow this repeat yet'

export interface ImportCalendar {
  id: string
  name: string
  /** The calendar's own colour (#RRGGBB) as on the iPhone; null when it has none. */
  color: string | null
  category: TimeBlockCategory
  picked: boolean
  shared: boolean
  /** A calendar the account can't write (a share or not): its items' iPhone fields can't be changed in the app (IT021). */
  readOnly: boolean
  sharedBy: string | null
  /** One of the app's own "Lasci · …" calendars (D4): its category is its area's. */
  area: AreaKey | null
  /** No longer in the iPhone's calendar home. */
  gone: boolean
  /** The first import has read every slice. */
  firstDone: boolean
  items: number
  lastReadAt: string | null
  problem: string | null
  skipped: Partial<Record<ImportSkip, number>>
  /** Removals on the iPhone held back (more than 20 at once), else null. */
  heldRemovals: number | null
}

export type SeriesState = 'asked' | 'accepted' | 'declined' | 'unsupported'

export interface ImportSeries {
  id: string
  calendarId: string
  summary: string
  state: SeriesState
  /** importRuleInWords(rule); null when unsupported. */
  words: string | null
  /** An IMPORT_UNSUPPORTED key, 'several-days' or 'other'. */
  unsupported: string | null
  /** The mapped rule, when the function sends it (for the next dates); not in §5's shape yet, so optional. */
  rule: ImportRule | null
}

export interface ImportList {
  calendars: ImportCalendar[]
  series: ImportSeries[]
  /** The app's own deletes held by the 20-an-hour guard. */
  held: { out: number }
  max: number
  /** The last import run failed before any calendar was read ("Last read failed DD.MM.YYYY HH:MM — why"); null once a
   *  run gets that far again. */
  runProblem: string | null
}

export type SeriesAnswer = 'accept' | 'decline' | 'ask'
export type SeriesResult = 'accepted' | 'declined' | 'asked' | 'not_asked' | 'not_picked' | 'not_ours' | 'gone' | 'ignored'

export interface SeriesAnswerResult { result: SeriesResult; planId: string | null; why: string | null }

/** One linked item from app_icloud_import_marks() (220): no address in it. */
export interface ImportMark {
  entity: 'slot' | 'plan'
  entityId: string
  taskId: string | null
  calendarId: string
  calendarName: string
  calendarColor: string | null
  readOnly: boolean
  shared: boolean
  /** Its calendar is not picked (D8): left out in the view, never in a query. */
  hidden: boolean
  invitees: number
  /** A change waits for the owner's Send (D11). */
  confirmNeeded: boolean
  /** The queue row that waits (220/221's marks): the slot or the plan the Send confirms — a day of a series names the
   *  day's slot. Null when nothing waits, or on a database without these columns (then nothing is confirmed blind). */
  waiting: { entity: 'slot' | 'plan'; id: string; requestedAt: string } | null
}

/** `changed`: the waiting change is no longer the one the owner was shown (`p_seen`) — nothing was sent; ask again. */
export type ConfirmAnswer = 'confirmed' | 'dropped' | 'not_needed' | 'nothing' | 'changed'

// ── Checked where it enters ──────────────────────────────────────────────────

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isId = isNoticeUuid
const COLOR = /^#[0-9A-F]{6}$/i
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/
const count = (x: unknown): number | null => (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 1_000_000 ? x : null)
/** Text for the screen: control and bidi characters out, trimmed, at most `max` characters. */
export function cardText(x: unknown, max: number): string | null {
  if (typeof x !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const t = x.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()
  return t ? [...t].slice(0, max).join('') : null
}
const isCategory = (x: unknown): x is TimeBlockCategory => typeof x === 'string' && (IMPORT_CATEGORIES as readonly string[]).includes(x)
const isArea = (x: unknown): x is AreaKey => typeof x === 'string' && (AREA_KEYS as readonly string[]).includes(x)

export function parseImportCalendar(x: unknown): ImportCalendar | null {
  if (!isObj(x) || !isId(x.id)) return null
  const name = cardText(x.name, 100)
  if (!name) return null
  const skipped: Partial<Record<ImportSkip, number>> = {}
  if (isObj(x.skipped)) {
    for (const [k, v] of Object.entries(x.skipped)) {
      const n = count(v)
      if (Object.hasOwn(IMPORT_SKIPS, k) && n) skipped[k as ImportSkip] = n
    }
  }
  const held = count(x.heldRemovals)
  // Shared and read-only are two facts (220): a calendar the account can't write need not be a share.
  const shared = x.shared === true
  return {
    id: x.id.toLowerCase(), name,
    color: typeof x.color === 'string' && COLOR.test(x.color) ? x.color.toUpperCase() : null,
    category: isCategory(x.category) ? x.category : 'other',
    picked: x.picked === true, shared, readOnly: x.readOnly === true,
    sharedBy: shared ? cardText(x.sharedBy, 100) : null,
    area: isArea(x.area) ? x.area : null,
    gone: x.gone === true, firstDone: x.firstDone === true,
    items: count(x.items) ?? 0,
    lastReadAt: typeof x.lastReadAt === 'string' && STAMP.test(x.lastReadAt) ? x.lastReadAt : null,
    problem: cardText(x.problem, 300),
    skipped,
    heldRemovals: held ? held : null,
  }
}

/** A rule as the function sends it, checked as icloud_import_rule_ok does (only for showing the next dates). */
export function parseImportRule(x: unknown): ImportRule | null {
  if (!isObj(x)) return null
  const kind = x.repeat_kind
  if (kind !== 'weekly' && kind !== 'monthly' && kind !== 'interval') return null
  const days = x.days_of_week ?? []
  if (!Array.isArray(days) || days.some(d => !Number.isInteger(d) || d < 0 || d > 6) || new Set(days).size !== days.length) return null
  if (!isIsoDay(x.effective_from)) return null
  const until = x.repeat_until ?? null
  const times = x.repeat_count ?? null
  if (until !== null && !isIsoDay(until)) return null
  if (times !== null && (!Number.isInteger(times) || (times as number) < 1 || (times as number) > MAX_REPEAT_COUNT)) return null
  if (until !== null && times !== null) return null
  const interval = x.repeat_interval ?? null
  const unit = x.repeat_unit ?? null
  const startDay = Number((x.effective_from as string).slice(8, 10))
  if (kind === 'weekly') {
    if (!days.length || interval !== null || unit !== null) return null
  } else if (kind === 'monthly') {
    if (days.length || interval !== null || unit !== null || startDay > 28) return null
  } else {
    if (!Number.isInteger(interval) || (interval as number) < 2 || (interval as number) > MAX_REPEAT_INTERVAL) return null
    if (unit !== 'day' && unit !== 'week' && unit !== 'month') return null
    if ((unit === 'week') !== (days.length > 0)) return null
    if (unit === 'month' && startDay > 28) return null
  }
  return {
    repeat_kind: kind, days_of_week: [...days as number[]].sort((a, b) => a - b),
    repeat_interval: interval as number | null, repeat_unit: unit as ImportRule['repeat_unit'],
    effective_from: x.effective_from as string, repeat_until: until as string | null, repeat_count: times as number | null,
  }
}

const SERIES_STATES: readonly SeriesState[] = ['asked', 'accepted', 'declined', 'unsupported']

export function parseImportSeries(x: unknown): ImportSeries | null {
  if (!isObj(x) || !isId(x.id) || !isId(x.calendarId)) return null
  if (typeof x.state !== 'string' || !(SERIES_STATES as readonly string[]).includes(x.state)) return null
  const unsupported = typeof x.unsupported === 'string' && /^[a-z-]{1,40}$/.test(x.unsupported) ? x.unsupported : null
  const state = x.state as SeriesState
  return {
    id: x.id.toLowerCase(), calendarId: x.calendarId.toLowerCase(),
    summary: cardText(x.summary, 200) ?? 'An iPhone event',
    state,
    words: unsupported ? null : cardText(x.words, 200),
    unsupported: unsupported ?? (state === 'unsupported' ? 'other' : null),
    rule: unsupported ? null : parseImportRule(x.rule),
  }
}

/** importList's answer, checked: bad rows are dropped; null when the answer isn't the shape at all. */
export function parseImportList(x: unknown): ImportList | null {
  if (!isObj(x) || !Array.isArray(x.calendars) || !Array.isArray(x.series)) return null
  const calendars = x.calendars.slice(0, 200).map(parseImportCalendar).filter((c): c is ImportCalendar => !!c)
  const known = new Set(calendars.map(c => c.id))
  const series = x.series.slice(0, 1000).map(parseImportSeries).filter((s): s is ImportSeries => !!s && known.has(s.calendarId))
  const max = count(x.max)
  return {
    calendars, series,
    held: { out: isObj(x.held) ? count(x.held.out) ?? 0 : 0 },
    max: max && max <= IMPORT_MAX_PICKED ? max : IMPORT_MAX_PICKED,
    runProblem: cardText(x.runProblem, 500),
  }
}

/** importPick's and importCategory's answer: `{ calendar }`. */
export function parseCalendarAnswer(x: unknown): ImportCalendar | null {
  return isObj(x) ? parseImportCalendar(x.calendar) : null
}

const SERIES_RESULTS: readonly SeriesResult[] = ['accepted', 'declined', 'asked', 'not_asked', 'not_picked', 'not_ours', 'gone', 'ignored']

export function parseSeriesAnswer(x: unknown): SeriesAnswerResult {
  if (!isObj(x) || typeof x.result !== 'string' || !(SERIES_RESULTS as readonly string[]).includes(x.result)) {
    throw new Error('The answer from iCloud was not one the app knows')
  }
  return { result: x.result as SeriesResult, planId: isId(x.planId) ? x.planId.toLowerCase() : null, why: cardText(x.why, 200) }
}

/** heldRelease's answer: how many were handled, and the app rows it deleted (a calendar's Send; its Undo takes back
 *  only these). */
export interface HeldAnswer { count: number; deleted: string[] }

export function parseHeldAnswer(x: unknown): HeldAnswer {
  const n = isObj(x) ? count(x.count) : null
  if (n === null || !isObj(x)) throw new Error('The answer from iCloud was not one the app knows')
  // Checked where it enters: ids only (an Undo looks up saves by them), at most what a run can delete.
  const deleted = Array.isArray(x.deleted) ? [...new Set(x.deleted.filter(isId).map(v => v.toLowerCase()))].slice(0, 5000) : []
  return { count: n, deleted }
}

export function parseImportMarks(rows: unknown): ImportMark[] {
  if (!Array.isArray(rows)) return []
  const out: ImportMark[] = []
  for (const r of rows) {
    if (!isObj(r) || (r.entity !== 'slot' && r.entity !== 'plan') || !isId(r.entity_id) || !isId(r.calendar_id)) continue
    out.push({
      entity: r.entity, entityId: r.entity_id.toLowerCase(),
      taskId: isId(r.task_id) ? r.task_id.toLowerCase() : null,
      calendarId: r.calendar_id.toLowerCase(),
      calendarName: cardText(r.calendar_name, 100) ?? 'iPhone calendar',
      calendarColor: typeof r.calendar_color === 'string' && COLOR.test(r.calendar_color) ? r.calendar_color.toUpperCase() : null,
      // Shared and read-only are two facts (P6): a calendar the account can't write need not be a share (220).
      readOnly: r.read_only === true, shared: r.shared === true, hidden: r.hidden === true,
      invitees: count(r.invitees) ?? 0, confirmNeeded: r.confirm_needed === true,
      waiting: r.confirm_needed === true && (r.waiting_entity === 'slot' || r.waiting_entity === 'plan') && isId(r.waiting_id)
        && typeof r.waiting_requested_at === 'string' && STAMP.test(r.waiting_requested_at)
        ? { entity: r.waiting_entity, id: r.waiting_id.toLowerCase(), requestedAt: r.waiting_requested_at } : null,
    })
  }
  return out
}

export function parseConfirmAnswer(x: unknown): ConfirmAnswer {
  if (x === 'confirmed' || x === 'dropped' || x === 'not_needed' || x === 'nothing' || x === 'changed') return x
  throw new Error('The answer from the database was not one the app knows')
}

/** The marks by `entity:id` and by task (for P6's item screen and lists). */
export function marksIndex(marks: readonly ImportMark[]): { byEntity: Map<string, ImportMark>; byTask: Map<string, ImportMark> } {
  const byEntity = new Map<string, ImportMark>()
  const byTask = new Map<string, ImportMark>()
  for (const m of marks) {
    byEntity.set(`${m.entity}:${m.entityId}`, m)
    if (m.taskId && !byTask.has(m.taskId)) byTask.set(m.taskId, m)
  }
  return { byEntity, byTask }
}

// ── The Day plan's and the month's filter (D10: "something that can be filtered") ─────────────────────────────────

/**
 * Which iPhone events the Day plan and the month show — a view rule over the marks, like `hidden` (D8), never a
 * filter on a read (NEVER_HIDES). It narrows only the iPhone events: the app's own items always show. `all`: every
 * picked calendar; `own`: not the shared ones; `shared`: only the shared ones; `none`: no iPhone event;
 * `cal:<id>`: one calendar.
 */
export type ImportFilter = 'all' | 'own' | 'shared' | 'none' | `cal:${string}`

/** Remembered on this device (a view choice, as the month's kinds) and cleared at sign-out (security/accountState.ts). */
export const IMPORT_FILTER_KEY = 'lasci.daily.iphoneFilter'

/** The stored choice, checked where it enters (a calendar by its uuid only); anything else is `all`. */
export function parseImportFilter(x: unknown): ImportFilter {
  if (x === 'all' || x === 'own' || x === 'shared' || x === 'none') return x
  if (typeof x === 'string' && x.startsWith('cal:') && isId(x.slice(4))) return `cal:${x.slice(4).toLowerCase()}`
  return 'all'
}

export interface FilterCalendar { id: string; name: string; color: string | null; shared: boolean }

/** The calendars the marks name (a picked one's items: an unticked one's are hidden anyway — D8), by name. */
export function filterCalendars(marks: readonly ImportMark[]): FilterCalendar[] {
  const by = new Map<string, FilterCalendar>()
  for (const m of marks) if (!m.hidden && !by.has(m.calendarId)) by.set(m.calendarId, { id: m.calendarId, name: m.calendarName, color: m.calendarColor, shared: m.shared })
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The choice in force: a calendar no longer among the marks (unticked, gone) falls back to all. */
export function filterInForce(f: ImportFilter, calendars: readonly FilterCalendar[]): ImportFilter {
  if (f.startsWith('cal:')) return calendars.some(c => `cal:${c.id}` === f) ? f : 'all'
  if ((f === 'own' || f === 'shared') && !calendars.some(c => c.shared)) return 'all'
  return f
}

/** Whether an item with this mark shows under the filter (no mark: the app's own item — always). */
export function importFilterShows(f: ImportFilter, mark: Pick<ImportMark, 'calendarId' | 'shared'> | null): boolean {
  if (!mark) return true
  switch (f) {
    case 'all': return true
    case 'none': return false
    case 'own': return !mark.shared
    case 'shared': return mark.shared
    default: return f === `cal:${mark.calendarId}`
  }
}

export interface FilterChoice { value: ImportFilter; label: string; short: string; hint?: string; color?: string | null }

/** The dropdown's choices: the four kinds (Shared ones only when a shared calendar is in), then each calendar. */
export function importFilterChoices(calendars: readonly FilterCalendar[]): FilterChoice[] {
  const shared = calendars.some(c => c.shared)
  return [
    { value: 'all', label: 'All iPhone calendars', short: 'All' },
    ...(shared ? [
      { value: 'own' as const, label: 'Mine (not shared)', short: 'Mine' },
      { value: 'shared' as const, label: 'Shared only', short: 'Shared' },
    ] : []),
    ...calendars.map(c => ({ value: `cal:${c.id}` as const, label: c.name, short: c.name, hint: c.shared ? 'Shared' : undefined, color: c.color })),
    { value: 'none', label: 'No iPhone events', short: 'None' },
  ]
}

// ── What the card shows ──────────────────────────────────────────────────────

/** The picked calendars come first, then by name; area calendars after the owner's own. */
export function calendarOrder(list: readonly ImportCalendar[]): ImportCalendar[] {
  return [...list].sort((a, b) => Number(b.picked) - Number(a.picked) || Number(!!a.area) - Number(!!b.area) || a.name.localeCompare(b.name))
}

export interface TickState {
  /** The switch can be used now. */
  enabled: boolean
  /** Its tooltip and accessible description: starts with the switch's own word, "Bring in". */
  tip: string
}

/** The calendar's switch: off is only a filter (D8), on is capped at `max` and asks for a fresh sign-in. */
export function tickState(c: ImportCalendar, pickedCount: number, max: number): TickState {
  if (c.picked) return { enabled: true, tip: 'Bring in: on · turning it off only hides its items and pauses its sync — nothing is deleted, here or on the iPhone' }
  if (c.gone) return { enabled: false, tip: 'Bring in: gone from the iPhone · its items stay, hidden' }
  if (pickedCount >= max) return { enabled: false, tip: `Bring in: at most ${max} calendars come in · turn one off first` }
  return { enabled: true, tip: 'Bring in: its events come into the app and edits go back to the iPhone (asks for a recent sign-in)' }
}

/** What the turn-off toast says (D8). */
export const HIDDEN_TEXT = 'Hidden; nothing is deleted'

export function pickMessage(c: ImportCalendar): string {
  return c.picked ? `${c.name} comes in · first read starting` : `${c.name}: ${HIDDEN_TEXT}`
}

/** The calendar's small line: its items, how far the first import is, and when it was read last. */
export function calendarFacts(c: ImportCalendar, formatStamp: (iso: string) => string): string[] {
  const out: string[] = []
  if (c.items || c.picked) out.push(`${c.items} item${c.items === 1 ? '' : 's'}`)
  if (c.picked && !c.firstDone) out.push('first import running')
  if (c.lastReadAt) out.push(`read ${formatStamp(c.lastReadAt)}`)
  else if (c.picked) out.push('not read yet')
  return out
}

/** Its sharing marks: "Shared", "Read-only", "by X". */
export function shareMarks(c: ImportCalendar): string[] {
  if (!c.shared) return []
  return ['Shared', ...(c.readOnly ? ['Read-only'] : []), ...(c.sharedBy ? [`by ${c.sharedBy}`] : [])]
}

/** What was not brought in, by reason, most first. */
export function skippedLines(skipped: ImportCalendar['skipped']): { key: ImportSkip; label: string; count: number }[] {
  return (Object.entries(skipped) as [ImportSkip, number][])
    .filter(([k, n]) => Object.hasOwn(IMPORT_SKIPS, k) && n > 0)
    .map(([key, n]) => ({ key, label: IMPORT_SKIPS[key], count: n }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export function skippedTotal(skipped: ImportCalendar['skipped']): number {
  return skippedLines(skipped).reduce((s, l) => s + l.count, 0)
}

/** Why a repeat can't be followed, in words. */
export function unsupportedReason(key: string | null): string {
  if (key && Object.hasOwn(IMPORT_UNSUPPORTED, key)) return IMPORT_UNSUPPORTED[key as keyof typeof IMPORT_UNSUPPORTED]
  if (key === 'several-days') return 'each of its days lasts more than a day'
  return 'a repeat the app has no rule for'
}

/** The series to answer (asked or unsupported, oldest first as listed) and the declined ones (Ask again). */
export function seriesGroups(series: readonly ImportSeries[]): { waiting: ImportSeries[]; declined: ImportSeries[] } {
  return {
    waiting: series.filter(s => s.state === 'asked' || s.state === 'unsupported'),
    declined: series.filter(s => s.state === 'declined'),
  }
}

/** A series can be accepted only while asked with a rule the app follows. */
export const canAccept = (s: ImportSeries) => s.state === 'asked' && !s.unsupported

/** The series named by `?series=`: a uuid (the notices' NOTICE_UUID, through isNoticeUuid) that is among importList's series, else null — nothing opens. */
export function seriesFromParam(param: string | null, list: ImportList | null | undefined): ImportSeries | null {
  if (!isNoticeUuid(param) || !list) return null
  const id = param.toLowerCase()
  return list.series.find(s => s.id === id) ?? null
}

/** The next days the repeat falls on, from today (or its first day, when that is later). */
export function seriesNextDays(rule: ImportRule | null, today: string, n = 5): string[] {
  if (!rule || !isIsoDay(today)) return []
  const from = rule.effective_from > today ? rule.effective_from : today
  return nextOccurrences(rule, from, n)
}

/** The toast for an answer: every result the function can give says what happened. */
export function seriesAnswerMessage(r: SeriesAnswerResult): string {
  switch (r.result) {
    case 'accepted': return 'Repeat brought in'
    case 'declined': return 'Declined · not asked again'
    case 'asked': return 'Asked again · answer it in Settings'
    case 'not_asked': return 'Already answered'
    case 'not_picked': return 'Its calendar is not picked · nothing brought in'
    case 'not_ours': return 'Not one of your calendars · nothing changed'
    case 'gone': return 'Gone from the iPhone · nothing brought in'
    case 'ignored': return `Not brought in${r.why ? ` · ${r.why}` : ''}`
  }
}

/** Held deletes: the toast for Send / Keep. */
export function heldMessage(n: number, send: boolean, own: boolean): string {
  const what = `${n} ${own ? 'delete' : 'removal'}${n === 1 ? '' : 's'}`
  if (send) return own ? `${what} sent to the iPhone` : `${what} applied in the app`
  return own ? `${what} kept · the events come back` : `${what} kept · the items stay`
}
