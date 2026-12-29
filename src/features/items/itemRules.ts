// ─────────────────────────────────────────────────────────────────────────────
//  One item (migration 155) — the PURE rules every screen and the data layer
//  share, in ONE place: which Google home an item gets by default, which
//  choices can't be saved, which To-Do section a day files it under, how
//  stored rows open in the sheet (itemFromRows), and what a save says
//  (describeSaved). The sheet's helpers (items/sheetRules.ts) re-export
//  these — never a second copy. Background: docs/features/tasks.md and
//  planning-calendar.md → "One item (155)". Imports only pure modules
//  (sucrase verify: scripts/verify-item-rules.cjs, verify-sheet-rules.cjs).
//
//  How an item is stored (the RPC app_save_item writes it; itemFromRows reads
//  it back):
//    task (always, but a repeat's rule)  title, notes (description), domain,
//        priority, section (follows the day), start_date (a window's start),
//        due_date / due_time — the DEADLINE when the item has one ("+
//        Deadline", due by), otherwise the item's own day and time. Daily
//        places a task with no slot at its due_time, so a deadline never
//        lands there as a do-time: an item with a day AND a deadline always
//        has a slot holding the day.
//    slot (time_blocks, task_id) — the item's day and time ("do it at"):
//        made for a time, for a day shown on Google Calendar, and for a day
//        whose deadline is elsewhere. start_time null = a day with no time
//        (on Google Calendar: all-day); busy false = a time with no length
//        (duration_minutes then holds a nominal 15; Google: Free).
//    rule (schedule_blocks) — a repeat: kind, days, start (effective_from),
//        start_time / end_time (both null = no time), busy, google_target,
//        domain / priority / notes for the days it becomes.
//    one day of a repeat — a slot marked with the rule and that day
//        (schedule_block_id + occurrence_date, 142) and its task.
//  Reading back: the slot's day and time are the item's; the task's due is a
//  deadline only when it differs from the slot's (another day, or another
//  time); a task with no slot is on its due day and time.
// ─────────────────────────────────────────────────────────────────────────────

import type { ScheduleBlock, TimeBlock, TimeBlockCategory } from '../daily/types'
import type { LiveTaskSection, Task, TaskDomain, TaskSection } from '../todo/types'
import { liveSection, sectionForDay } from '../todo/taskRules'
import { afterDoneOf, afterDoneText, ruleOfTask } from '../todo/afterDone'
import { labelsOf } from '../todo/taskLabels'
import { placeOfRow } from './itemPlace'
import { eventAlerts, eventShowAs, eventTravel, eventUrl } from '../calendar/calendarEventRules'
import { repeatEndOfRow } from './itemCalendarFields'
import type { ItemCalendarColumns } from '../daily/types'
import { addDaysIso, dayNumber, repeatSummary, type RepeatKind, type RepeatRule, type RepeatUnit } from '../daily/recurrence'
import type { ImportMark } from '../calendar/imports/importCardRules'
import { formatDate } from '../../shared/utils/dateFormat'
import type {
  GoogleTarget, GoogleTargetProblem, ItemInput, RepeatDayAction, RepeatInput, SavedItem,
} from './itemTypes'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)/

/** 'HH:MM[:SS]' → 'HH:MM', or null. */
export function hhmm(t: string | null | undefined): string | null {
  const m = HHMM.exec(t ?? '')
  return m ? `${m[1]}:${m[2]}` : null
}
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

// ── Where it goes (owner, 15.10.2026; Apple Calendar only since 25.11.2026) ──
//  The owner reads to-dos in the Google Tasks widget on the iPhone and the
//  day's events in Apple Calendar. `google_target` keeps its name: 'calendar'
//  is the item's calendar — Apple Calendar, through its area (Settings →
//  Calendar); Google Calendar is no longer one (owner: "Google calendar can be
//  removed").

/** Where an item goes when nobody picked: a time or a repeat → the calendar
 *  (a repeat without a time is an all-day series); no time → Google Tasks.
 *  Never both by default. */
export function defaultGoogleTarget(input: Pick<ItemInput, 'time' | 'repeat'>): GoogleTarget {
  return input.time || input.repeat ? 'calendar' : 'tasks'
}

/** Why a choice doesn't fit the item, or null: a calendar choice in an area that has none (not in use, Settings →
 *  Calendar) is said in the sheet. Google Tasks can't repeat through its API, but since 156 a repeat on Google Tasks
 *  is "one per day": each day's task (made on its day) is a Google Task — so nothing is blocked. (Both used to warn
 *  "Shows twice in Google Calendar"; with Apple Calendar the event and the Google Task are in two apps.) */
export function googleTargetProblem(input: Pick<ItemInput, 'repeat' | 'google'>, app: CalendarApp = 'apple'): GoogleTargetProblem | null {
  if ((input.google === 'calendar' || input.google === 'both') && app === 'none') {
    return { level: 'warning', message: 'Its area has no calendar — turn it on in Settings → Calendar' }
  }
  if ((input.google === 'calendar' || input.google === 'both') && app === 'icloud-off') {
    return { level: 'warning', message: 'iCloud not connected — connect it in Settings → Subscriptions' }
  }
  return null
}

/** Whether the item's area has a calendar (Settings → Calendar): Apple Calendar when it is in use and iCloud is
 *  connected; 'icloud-off' when it is in use but iCloud is not connected (nothing reaches Apple, so nothing may say
 *  "Apple Calendar"); 'none' when the area is off. Google Tasks is Google Tasks either way. (Google Calendar was the
 *  other app until 25.11.2026.) */
export type CalendarApp = 'apple' | 'none' | 'icloud-off'

/** Anything that stops a save (null = it can be saved); the database refuses the same. */
export function itemInputProblem(input: ItemInput): string | null {
  if (!input.title.trim()) return 'A title is needed'
  if (input.time && !HHMM.test(input.time)) return 'That time isn\'t HH:MM'
  if (input.date && !ISO_DAY.test(input.date)) return 'That day isn\'t a date'
  if (input.time && !input.date && !input.repeat) return 'A time needs a day'
  if (input.durationMinutes != null && (input.durationMinutes < 1 || input.durationMinutes > 1440)) return 'A length is 1 minute to 24 hours'
  if (input.scope === 'day' && (!input.scheduleBlockId || !input.occurrenceDate)) return 'Which day of the repeat?'
  const r = input.repeat
  if (r && input.scope !== 'day') {
    if (!ISO_DAY.test(r.startsOn)) return 'The repeat needs a start day'
    if (r.kind === 'weekly' && !(r.daysOfWeek ?? []).length) return 'Pick at least one day'
    if (r.kind === 'interval' && r.unit === 'week' && !(r.daysOfWeek ?? []).length) return 'Pick at least one day'
    if (r.kind === 'interval' && !(Number(r.interval) >= 1 && Number(r.interval) <= 99)) return 'Every 1–99'
    if (r.kind === 'dates' && !(r.dates ?? []).length) return 'Pick at least one date'
    if (r.kind === 'dates' && (r.dates ?? []).length > 366) return 'Pick at most 366 dates'
    const problem = googleTargetProblem(input)
    if (problem?.level === 'blocked') return problem.message
  }
  if (input.repeatAfter) {
    if (r || input.scope === 'day') return 'After done is for an item that doesn’t repeat on set days'
    if (!afterDoneOf(input.repeatAfter.every, input.repeatAfter.unit)) return 'After done: 1 to 99'
  }
  if ((input.google === 'calendar' || input.google === 'both') && !input.date && !(r && input.scope !== 'day')) {
    return 'A calendar needs a day — pick one, or choose Google Tasks'
  }
  return null
}

// ── Section ──────────────────────────────────────────────────────────────────

/**
 * Inbox / Today / Backlog are not picked in the sheet: they follow the date
 * (owner, 15.10.2026) — no date → Inbox, today → Today, another day →
 * Backlog. A screen that keeps sections (the Tasks tab) passes
 * `input.section`; an existing item with no day keeps its own (`current`, a
 * retired one reads Backlog).
 */
export function sectionForItem(
  input: Pick<ItemInput, 'date'> & Partial<Pick<ItemInput, 'section'>>, today: string, current?: TaskSection | null,
): LiveTaskSection {
  if (input.section) return input.section
  if (input.date != null) return sectionForDay(input.date, today)
  return current ? liveSection(current) : 'inbox'
}

// ── Repeat: RepeatInput ⇄ schedule_blocks' columns ──────────────────────────

export interface RepeatColumns {
  days_of_week: number[]
  repeat_kind?: RepeatKind | null
  repeat_interval?: number | null
  repeat_unit?: RepeatUnit | null
  repeat_dates?: string[] | null
}

/** A rule's columns as the sheet's RepeatInput (days sorted, dates sorted). */
export function repeatInputFromColumns(row: RepeatColumns, startsOn: string): RepeatInput {
  const kind = row.repeat_kind ?? 'weekly'
  return {
    kind,
    ...(kind !== 'dates' ? { daysOfWeek: [...new Set(row.days_of_week ?? [])].sort((a, b) => a - b) } : {}),
    ...(kind === 'interval' ? { interval: row.repeat_interval ?? 2, unit: row.repeat_unit ?? 'week' } : {}),
    ...(kind === 'dates' ? { dates: [...(row.repeat_dates ?? [])].sort() } : {}),
    startsOn,
  }
}

/** The sheet's RepeatInput as a recurrence.ts rule (to describe or project it). */
export function repeatRuleOf(r: RepeatInput): RepeatRule {
  const kind = r.kind === 'interval' && Number(r.interval) === 1
    ? (r.unit === 'month' ? 'monthly' : 'weekly')
    : r.kind
  const days = r.kind === 'interval' && Number(r.interval) === 1 && r.unit === 'day' ? [0, 1, 2, 3, 4, 5, 6] : (r.daysOfWeek ?? [])
  return {
    days_of_week: kind === 'dates' ? [] : days,
    repeat_kind: kind,
    repeat_interval: kind === 'interval' ? r.interval ?? 1 : null,
    repeat_unit: kind === 'interval' ? r.unit ?? 'week' : null,
    repeat_dates: kind === 'dates' ? r.dates ?? [] : null,
    effective_from: r.startsOn,
  }
}

// ── Saved rows → one item ────────────────────────────────────────────────────

// The columns read — Picks, so a screen can pass the rows it has; the 155
// columns are optional (a database before it has none of them).
type TaskRow = Pick<Task, 'id' | 'title' | 'description' | 'domain' | 'priority' | 'due_date' | 'due_time'
  | 'source_type' | 'source_id' | 'google_tasklist_id' | 'google_sync_enabled' | 'labels' | 'after_done_every' | 'after_done_unit'> & { google_target?: GoogleTarget | null }
type BlockRow = Pick<TimeBlock, 'id' | 'date' | 'title' | 'start_time' | 'duration_minutes' | 'category' | 'notes'
  | 'source_type' | 'source_id' | 'google_calendar_event_id'> & {
    busy?: boolean | null; google_target?: GoogleTarget | null; icloud_area?: string | null
    /** The zone its day and time are in (183); null = the home zone. */
    time_zone?: string | null
    /** 220 (D9): an iPhone event's last day when it spans days. */
    end_date?: string | null
    /** Where it happens (186): the jsonb as stored. */
    place?: unknown
  } & ItemCalendarColumns
/** A repeat rule; since 155 it may have no time (an all-day repeat). */
type PlanRow = Pick<ScheduleBlock, 'id' | 'title' | 'category' | 'days_of_week' | 'effective_from'
  | 'repeat_kind' | 'repeat_interval' | 'repeat_unit' | 'repeat_dates' | 'google_calendar_event_id'>
  & {
    google_target?: GoogleTarget | null; start_time: string | null; end_time: string | null; busy?: boolean | null
    domain?: TaskDomain | null; priority?: Task['priority'] | null; notes?: string | null
    /** The area calendar its series is in, in Apple Calendar (174). */
    icloud_area?: string | null
    /** The zone its times are in (183) — else the one its Google series was made in (147). */
    time_zone?: string | null
    google_calendar_time_zone?: string | null
    /** Where it happens (186): the jsonb as stored. */
    place?: unknown
    /** End Repeat (193). */
    repeat_until?: string | null
    repeat_count?: number | null
  } & ItemCalendarColumns

/** The calendar fields a row says (193), each only when the row has its column (a database before 193, or a read that
 *  left it out, leaves it unknown: the save keeps it). Read through the writers' own readers. */
function calendarFieldsOfRow(row: ItemCalendarColumns & { repeat_until?: string | null; repeat_count?: number | null }, repeat: boolean): Partial<ItemInput> {
  return {
    ...('alerts' in row ? { alerts: eventAlerts(row.alerts) } : {}),
    ...('show_as' in row ? { showAs: eventShowAs(row.show_as) } : {}),
    ...('url' in row ? { url: eventUrl(row.url) } : {}),
    ...('travel_minutes' in row ? { travelMinutes: eventTravel(row.travel_minutes) } : {}),
    ...(repeat && 'repeat_until' in row ? { repeatEnd: repeatEndOfRow(row) } : {}),
  }
}

/** The minutes between a rule's start and end (crossing midnight). */
function minutesBetween(start: string, end: string): number {
  const diff = minutesOf(end) - minutesOf(start)
  return diff > 0 ? diff : diff + 1440
}

/** The Google choice saved on the item (migration 155), or null on a row from before it. */
export function storedGoogleTarget(task?: TaskRow | null, block?: BlockRow | null, plan?: PlanRow | null): GoogleTarget | null {
  return task?.google_target ?? plan?.google_target ?? block?.google_target ?? null
}

/** Where a row from before 155 actually is on Google: a Calendar event on its
 *  slot or repeat, a Google Task while the task syncs, both, or neither —
 *  never a default, so saving an old item never moves it by itself. */
export function presentGoogleTarget(task?: TaskRow | null, block?: BlockRow | null, plan?: PlanRow | null): GoogleTarget {
  // On a calendar: Google's event, or — its area on Apple (2b-2, migration 175's SQL reads the same) — Apple's.
  const calendar = !!(block?.google_calendar_event_id || plan?.google_calendar_event_id || block?.icloud_area || plan?.icloud_area)
  const tasks = !!task?.google_sync_enabled
  return calendar && tasks ? 'both' : calendar ? 'calendar' : tasks ? 'tasks' : 'none'
}

const domainOfCategory = (c: TimeBlockCategory | string | null | undefined): TaskDomain =>
  c === 'work' ? 'work' : c === 'media' ? 'media' : 'personal'

/**
 * A saved item as the sheet's input: its task, its slot (a task's one-off
 * time_block, or a block of its own) and its repeat rule, as one thing. The
 * slot's day and time are the item's; the task's due is a deadline only when
 * it differs from the slot's — another day, or another time (before 155
 * they were two facts, 077). A slot without a start time, or one that
 * doesn't block (busy = false), has no length; so has a rule with no length.
 * The day of a repeat that is an item of its own opens as that item (scope
 * 'item': its save never touches the rule).
 */
export function itemFromRows(task?: TaskRow | null, block?: BlockRow | null, plan?: PlanRow | null): ItemInput {
  const time = plan ? hhmm(plan.start_time) : block ? hhmm(block.start_time) : hhmm(task?.due_time)
  const durationMinutes = plan
    ? (plan.start_time && plan.end_time && plan.busy !== false ? minutesBetween(plan.start_time, plan.end_time) : null)
    : block && block.start_time && block.busy !== false ? block.duration_minutes : null
  const slotDate = plan ? plan.effective_from ?? null : block ? block.date : null
  const date = slotDate ?? task?.due_date ?? null
  const dueTime = hhmm(task?.due_time)
  const deadline = (block || plan) && task?.due_date && (task.due_date !== slotDate || (!!dueTime && dueTime !== time))
    ? { date: task.due_date, time: dueTime }
    : null
  const source = task?.source_type && task.source_type !== 'manual'
    ? { type: task.source_type, id: task.source_id ?? '' }
    : block?.source_type ? { type: block.source_type, id: block.source_id ?? '' } : null
  return {
    taskId: task?.id ?? null,
    blockId: block?.id ?? null,
    scheduleBlockId: plan?.id ?? null,
    scope: plan ? 'all' : 'item',
    title: plan?.title ?? task?.title ?? block?.title ?? '',
    notes: plan?.notes ?? task?.description ?? block?.notes ?? null,
    domain: task?.domain ?? plan?.domain ?? domainOfCategory(block?.category ?? plan?.category),
    priority: task?.priority ?? plan?.priority ?? 'medium',
    date,
    time,
    durationMinutes,
    deadline,
    repeat: plan ? repeatInputFromColumns(plan, plan.effective_from ?? date ?? '') : null,
    google: storedGoogleTarget(task, block, plan) ?? presentGoogleTarget(task, block, plan),
    googleTaskList: task?.google_tasklist_id ?? null,
    ...(task && !plan ? { labels: labelsOf(task) } : {}),
    // It comes back after done (256): only when the row has the column (a database before 256 leaves it unknown).
    ...(task && !plan && task.after_done_every !== undefined ? { repeatAfter: ruleOfTask(task) } : {}),
    // The zone its times are in, as stored (183): a slot's, a plan's (else its Google series'). Null = the home zone.
    ...(plan ? { timeZone: plan.time_zone || plan.google_calendar_time_zone || null } : block ? { timeZone: block.time_zone ?? null } : {}),
    // Its place (186), only when the rows read say (a row without the column leaves it unknown: the save keeps it).
    ...(plan ? (plan.place !== undefined ? { place: placeOfRow(plan.place) } : {})
      : block && block.place !== undefined ? { place: placeOfRow(block.place) } : {}),
    // Its calendar fields (193): the repeat's, or the slot's — only those the rows read say.
    ...(plan ? calendarFieldsOfRow(plan, true) : block ? calendarFieldsOfRow(block, false) : {}),
    // An iPhone calendar's event (source 'calendar', 220 — the only slot that may span days): an all-day one's last
    // day, or null for one day. Absent for every other item (the save then never names a span).
    ...(block && !plan && block.source_type === 'calendar' && block.end_date !== undefined
      ? { endDate: block.start_time ? null : block.end_date ?? null } : {}),
    source,
  }
}

/** What an edit keeps when the field is left out — a move never sends them, so it can't rewrite them. */
const KEPT_WHEN_ABSENT = ['labels', 'repeatAfter', 'place', 'alerts', 'showAs', 'url', 'travelMinutes', 'timeZone', 'repeatEnd', 'link', 'endDate'] as const

/** A one-off item as a move saves it: the item, without the fields an edit keeps when they are left out. */
export function itemAsMove(item: ItemInput): ItemInput {
  const moved: ItemInput = { ...item, scope: 'item', section: null }
  for (const k of KEPT_WHEN_ABSENT) delete moved[k]
  return moved
}

/**
 * A one-off item moved to another day (owner, 27.11.2026: "if its moved it is moved!" — Move to today on an overdue
 * row, Needs a decision's day): the same item through the one save, only its day changed. Its time and length stay,
 * and so does a deadline on the new day or later; a deadline before it is dropped, so the due follows the slot and the
 * item is not left overdue. The database moves the due along with the slot (item_slot_moves_due); the section
 * follows the day (saveItemVia).
 */
export function movedToDay(item: ItemInput, day: string): ItemInput {
  const moved: ItemInput = { ...itemAsMove(item), date: day }
  if (moved.deadline && moved.deadline.date < day) moved.deadline = null
  return moved
}

// ── What it says ─────────────────────────────────────────────────────────────

/** 'HH:MM' + minutes → 'HH:MM' (wrapping past midnight). */
export function endOf(time: string, minutes: number): string {
  const total = (minutesOf(time) + minutes) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** An item whose area has no calendar (not in use): only its Google Task leaves the app. A repeat on Google Tasks is
 *  one Google Task per day (156). */
const NO_CALENDAR_WORDS: Record<GoogleTarget, string | null> = {
  tasks: 'on Google Tasks',
  calendar: null,
  both: 'on Google Tasks',
  none: null,
}
const REPEAT_NO_CALENDAR_WORDS: Partial<Record<GoogleTarget, string>> = {
  tasks: 'on Google Tasks, one per day',
  both: 'on Google Tasks, one per day',
}

/** An item whose area is in Apple Calendar (2b-2): the server sends its event after the save answered, so the
 *  line names where it is going — never that it is there yet. A Google Task reads as on Google Tasks. */
const APPLE_WORDS: Record<GoogleTarget, string | null> = {
  tasks: NO_CALENDAR_WORDS.tasks,
  calendar: 'sending to Apple Calendar',
  both: 'on Google Tasks · sending to Apple Calendar',
  none: null,
}
const REPEAT_APPLE_WORDS: Partial<Record<GoogleTarget, string>> = {
  tasks: REPEAT_NO_CALENDAR_WORDS.tasks,
  both: 'on Google Tasks, one per day · sending to Apple Calendar',
}

/** When the item is, as the toast says it: "15.10.2026 17:30–18:30", "Every week on Sun", "No date", "15.10.2026 · 4 weeks after done". */
export function itemWhenText(input: Pick<ItemInput, 'date' | 'time' | 'durationMinutes' | 'repeat' | 'repeatAfter'>): string {
  const time = hhmm(input.time)
  const clock = time ? (input.durationMinutes ? `${time}–${endOf(time, input.durationMinutes)}` : time) : ''
  if (input.repeat) {
    const summary = repeatSummary(repeatRuleOf(input.repeat))
    return clock ? `${summary}, ${clock}` : summary
  }
  // With the after-done rule beside it only the start: the line stays one on a phone.
  const at = input.repeatAfter ? time : clock
  const day = !input.date ? 'No date' : at ? `${formatDate(input.date)} ${at}` : formatDate(input.date)
  return input.repeatAfter ? `${day} · ${afterDoneText(input.repeatAfter)}` : day
}

/**
 * The save's one result line (every action says its result): "Added ·
 * 15.10.2026 17:30–18:30 · sending to Apple Calendar", "Saved for 15.10.2026
 * only · …", "Added · Every week on Sun · on Google Tasks, one per day".
 * `calendarApp`: whether the item's area has a calendar (useItemCalendarApp).
 */
export function describeSaved(input: ItemInput, saved: SavedItem, calendarApp: CalendarApp = 'apple'): string {
  const created = saved.created ?? (!input.taskId && !input.blockId && !input.scheduleBlockId)
  const day = saved.occurrenceDate ?? (input.scope === 'day' ? input.occurrenceDate : null)
  const verb = day ? `Saved for ${formatDate(day)} only` : created ? 'Added' : 'Saved'
  const parts = [verb, itemWhenText(day ? { ...input, repeat: null } : input)]
  if (input.deadline?.date) parts.push(`due ${formatDate(input.deadline.date)}${input.deadline.time ? ` ${hhmm(input.deadline.time)}` : ''}`)
  const [words, repeatWords] = calendarApp === 'apple' ? [APPLE_WORDS, REPEAT_APPLE_WORDS] : [NO_CALENDAR_WORDS, REPEAT_NO_CALENDAR_WORDS]
  const google = (input.repeat && !day ? repeatWords[input.google] : undefined) ?? words[input.google]
  if (google) parts.push(google)
  return parts.join(' · ')
}

/** One day of a repeat: "Done for 15.10.2026", "Skipped 15.10.2026", "15.10.2026 open again" ("… back to missed" for a past day). */
export function describeRepeatDay(action: RepeatDayAction | 'remove' | 'restore', date: string, missed = false): string {
  const d = formatDate(date)
  switch (action) {
    case 'done': return `Done for ${d}`
    case 'skip': return `Skipped ${d}`
    // A day that has passed goes back to Missed (219), never open.
    case 'undo': return missed ? `${d} back to missed` : `${d} open again`
    case 'remove': return `${d} deleted`
    case 'restore': return `${d} back in the repeat`
  }
}

/** "Convert old items"'s result line. */
export function describeConverted(converted: number): string {
  if (!converted) return 'Nothing to convert — every slot ahead is an item already'
  return `Converted ${converted} old ${converted === 1 ? 'slot' : 'slots'} into items`
}

/** Its own Undo's result line. */
export function describeConvertUndone(r: { undone: number; kept: number; already?: boolean }): string {
  if (r.already) return 'Already undone'
  const kept = r.kept ? ` · ${r.kept} kept (changed since)` : ''
  return `Conversion undone: ${r.undone} ${r.undone === 1 ? 'item is a slot' : 'items are slots'} again${kept}`
}

// ── iPhone calendars in the app (220, P6 — docs/features/icloud-import.md §8) ────

/** How a screen finds the marks (useImportMarks: by slot or plan, and by task). */
export interface ImportMarkLookup {
  markOf: (entity: 'slot' | 'plan', id: string | null | undefined) => ImportMark | null
  markOfTask: (taskId: string | null | undefined) => ImportMark | null
}

/** The ids a row or a screen has of an item: its task, its slot, and the repeat a day of it belongs to. */
export interface ItemRefs {
  taskId?: string | null
  blockId?: string | null
  /** The repeat: a plan, or the plan a day's task or slot belongs to (`schedule_block_id`). */
  scheduleBlockId?: string | null
}

/**
 * The iPhone event an item is (or null): its slot's (a one-off), its task's (the same one-off, read by task), else
 * its repeat's (an accepted series — a day of it split off is the series' event). From the marks only: the browser
 * never sees an address, a UID or an ETag.
 */
export function importMarkOf(lookup: ImportMarkLookup, ref: ItemRefs): ImportMark | null {
  return lookup.markOf('slot', ref.blockId) ?? lookup.markOfTask(ref.taskId) ?? lookup.markOf('plan', ref.scheduleBlockId)
}

/** "On your iPhone · Family · Shared · Read-only" — the mark's words (its tooltip and accessible name). */
export function importMarkWords(mark: Pick<ImportMark, 'calendarName' | 'shared' | 'readOnly'>): string {
  return ['On your iPhone', mark.calendarName, mark.shared && 'Shared', mark.readOnly && 'Read-only'].filter(Boolean).join(' · ')
}

/** D8: an item of a calendar the owner unticked is left out of the lists — in the view, never in a query (NEVER_HIDES). */
export function hiddenByImport(lookup: ImportMarkLookup, ref: ItemRefs): boolean {
  return importMarkOf(lookup, ref)?.hidden === true
}

/** A slot as a span reads it (time_blocks: its day, start, length and — for an iPhone event over days — end_date). */
export interface SpanRow {
  date: string
  start_time: string | null
  duration_minutes: number
  /** 220 (D9): an all-day item's last day, or a timed one's last day past 24 hours; null/absent = one day. */
  end_date?: string | null
}

const startMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/**
 * The last day an item covers (220's icloud_import_last_day): an all-day span's end_date; a timed span's from its
 * length (the day its last minute is on). A row without end_date is one day here — a timed slot that only crosses
 * midnight keeps the day plan's own tail rule (dayAgendaProjection).
 */
export function spanLastDay(b: SpanRow): string {
  if (!b.end_date) return b.date
  if (!b.start_time) return b.end_date
  return addDaysIso(b.date, Math.floor((startMinutes(b.start_time) + b.duration_minutes - 1) / 1440))
}

/** Which day of a span `day` is ("Day 2 of 5"), or null: not a span, or a day it doesn't cover. */
export function spanDay(b: SpanRow, day: string): { n: number; of: number } | null {
  if (!b.end_date) return null
  const last = spanLastDay(b)
  if (day < b.date || day > last) return null
  const of = dayNumber(last) - dayNumber(b.date) + 1
  return of > 1 ? { n: dayNumber(day) - dayNumber(b.date) + 1, of } : null
}

/** "Day 2 of 5". */
export const spanText = (s: { n: number; of: number }) => `Day ${s.n} of ${s.of}`

/** Every day a span covers after its first, up to `to` (inclusive) — the lists show it on each (D9). */
export function spanLaterDays(b: SpanRow, to: string): string[] {
  const last = spanLastDay(b)
  const out: string[] = []
  for (let d = addDaysIso(b.date, 1); d <= last && d <= to && out.length < 367; d = addDaysIso(d, 1)) out.push(d)
  return out
}
