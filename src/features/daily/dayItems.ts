// THE day as ONE list (owner, 15.10.2026: "one item"). A day used to be two
// panes — Schedule (slots, repeating plans, Google's own events) and Tasks — so a
// task with its slot showed twice and a repeat could not be ticked. Here every
// thing on a day becomes one row, split by TIME, never by the table a row
// lives in:
//   - a task with its slot on this day is ONE row (at the slot's time);
//   - a day of a repeating plan is a row with the Repeat mark: the plan's
//     projection and, since 156, the day's own task (made on its day — the
//     same row, never two), or 142's one-off day (a task + slot that names
//     the plan and the day) once it was edited on its own;
//   - a task with a time and no slot sits at that time as a moment; anything
//     with no time is "Anytime".
// Timed rows keep their place whatever their state (a ticked one is dimmed in
// its slot); untimed ones split into Anytime / Done / Cancelled. A day of a
// repeat that passed without a tick stays on its day as missed (156 closes
// its task as missed: cancelled + closed_reason) — never carried over.
//
// It reads only what the day reads already (useDayTasks' list, the one day
// schedule of daySchedule.ts, the slots' own tasks): nothing is filtered out
// of a task query (NEVER_HIDES). Pure — scripts/verify-day-items.cjs.

import { projectRecurringBlocksForDay, type RecurringBlockLike } from './components/dayAgendaProjection'
import { addDaysIso, dayNumber } from './recurrence'
import type { DayItem } from './daySchedule'
import { carriedToToday as carriedRule } from '../todo/taskRules'
import { spanDay, spanLastDay, type ItemRefs } from '../items/itemRules'
import type { Task, TaskStatus } from '../todo/types'

/** What a row can still become. null = nothing to tick (a slot with no task). */
export type RowState = 'open' | 'missed' | 'done' | 'skipped' | 'cancelled'

/**
 * Which controls a row gets:
 *  task     — a task (with its slot on this day when it has one): the task row and its actions;
 *  repeat   — a day of a repeating plan: tick / skip / undo that day (useRepeatDay);
 *  training — a planned training session (a slot or a plan's day): the session's own actions;
 *  slot     — a one-off slot with no task (made before "Convert old items"): no tick.
 *  (A Google Calendar event the app didn't make had a row of its own until Google Calendar went, 25.11.2026.)
 */
export type RowKind = 'task' | 'repeat' | 'training' | 'slot'

export type RowTask = Pick<Task, 'id' | 'title' | 'status' | 'due_date' | 'due_time'>
  & Partial<Pick<Task, 'schedule_block_id' | 'occurrence_date' | 'closed_reason' | 'source_type' | 'hevy_routine_id'>>

export interface DayRow<T extends RowTask = Task> {
  /** Unique on this day. */
  key:       string
  kind:      RowKind
  title:     string
  /** Hours on this day; null = anytime. */
  startHour: number | null
  /** Where a span ends on this day; null for a moment ("at 14:00") or anytime. */
  endHour:   number | null
  /** Holds time (counts as planned, can overlap). */
  busy:      boolean
  /** The part after midnight of something that started the day before. */
  spillover: boolean
  /** A continuation that is its task's row on this day: the task is on the day
   *  list only because it is open and overdue (its day was yesterday), so it
   *  sits here, once, instead of again under Anytime (continuationTakesTask). */
  carriesTask: boolean
  /** On a past day: the row's task is still open and due before today, so it is on today's list (overdue) — its
   *  live row is today's. Here it reads "On today", with no second tick (carriedToToday). */
  carried:   boolean
  state:     RowState | null
  /** The task behind the row, when it has one. */
  task:      T | null
  /** The schedule item behind it (slot, plan day), when it has one. */
  item:      DayItem | null
  /** A day of a repeating plan: the plan and the day (`acted`: the day is an
   *  item of its own — 142's task + slot, or a day's task (156) that left the
   *  repeat's projection, e.g. moved). A projection with its day's task is not
   *  acted on: the row has `task` and opens the repeat on that day. */
  repeat:    { scheduleBlockId: string; date: string; acted: boolean } | null
  /** Shares time with another row that holds time. */
  overlaps:  boolean
  /** An iPhone event over several days (220, D9): which of its days this is ("Day 2 of 5") and its last day — it is on
   *  every day it covers, tickable on each (D5), and never "On today" or overdue while it lasts. */
  span?:     { n: number; of: number; last: string } | null
}

export interface DayRows<T extends RowTask = Task> {
  /** No time, still to do (a missed repeat day too). */
  anytime:   DayRow<T>[]
  /** Everything with a time, in time order, whatever its state. */
  timed:     DayRow<T>[]
  /** No time, done on this day. */
  done:      DayRow<T>[]
  /** No time, cancelled or skipped. */
  cancelled: DayRow<T>[]
}

/** The zone a row's time is in (183): its slot's, else its plan's (else the one its Google series was made in, before
 *  183); null = the home zone. */
export function rowTimeZone(row: Pick<DayRow, 'item'>): string | null {
  const block = row.item?.block
  if (block) return block.time_zone ?? null
  const plan = row.item?.template
  return plan ? plan.time_zone || plan.google_calendar_time_zone || null : null
}

/** Hours on a day as HH:MM (9.5 → "09:30"). */
export function hourLabel(h: number): string {
  // Rounded as a whole, so 09:59:45 reads 10:00, never 09:60.
  const total = Math.round(h * 60)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Where a span ends on its day: past midnight it ends at "midnight", never "24:00". */
export const untilLabel = (h: number) => (h >= 24 ? 'midnight' : hourLabel(h))

/**
 * The sheet for one day of a repeat: `occurrenceDate` makes it offer This day
 * | All days (the one-item sheet); `defaults.date` is the day for an older one.
 * Built as a value, not a literal, so the request also type-checks where the
 * request type doesn't list `occurrenceDate` yet.
 */
export function repeatDayRequest(scheduleBlockId: string, date: string) {
  const request = { kind: 'schedule-block' as const, id: scheduleBlockId, occurrenceDate: date, defaults: { date } }
  return request
}

const hourOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h + (m || 0) / 60
}

function taskState(status: TaskStatus | null | undefined, closedReason?: string | null): RowState {
  if (status === 'done') return 'done'
  // An iPhone event whose last day passed unticked (220, D5: 156's rule) reads as Missed, as a repeat's day does.
  if (status === 'cancelled') return closedReason === 'missed' ? 'missed' : 'cancelled'
  return 'open'
}

/** A repeat's day: done / skipped / missed (its task — 156 closes a day that
 *  passed unticked as missed), else missed once the day is over. */
export function repeatState(task: Pick<RowTask, 'status' | 'closed_reason'> | null | undefined, date: string, today: string): RowState {
  if (task?.status === 'done') return 'done'
  if (task?.status === 'cancelled') return task.closed_reason === 'missed' ? 'missed' : 'skipped'
  return date < today ? 'missed' : 'open'
}

/**
 * What a repeat's day offers (owner, 07.12.2026: "Skip works, no tick"): a skipped day has no tick — only Undo skip
 * in ⋯; a missed day keeps its late tick (the owner may have gone and forgotten to tick) and offers Skip this day
 * (219 turns it into Skipped); a done day offers Not done.
 */
export function repeatDayOffers(state: RowState | null): { tick: boolean; menu: 'undo-skip' | 'not-done' | 'skip' } {
  if (state === 'skipped') return { tick: false, menu: 'undo-skip' }
  if (state === 'done') return { tick: true, menu: 'not-done' }
  return { tick: true, menu: 'skip' }
}

/** A day of a repeat (156): `planId:yyyy-MM-dd`. */
export const repeatDayKey = (scheduleBlockId: string, date: string) => `${scheduleBlockId}:${date}`

/** The repeat days that are tasks already (156: made on their day, or ticked
 *  ahead): their projection is the same day, never counted twice. */
export function repeatDayKeys(tasks: readonly Partial<Pick<Task, 'schedule_block_id' | 'occurrence_date'>>[]): Set<string> {
  const keys = new Set<string>()
  for (const t of tasks) if (t.schedule_block_id && t.occurrence_date) keys.add(repeatDayKey(t.schedule_block_id, t.occurrence_date))
  return keys
}

const isTrainingTaskRow = (t: RowTask) => t.source_type === 'training_session' || !!t.hevy_routine_id

const isTraining = (i: DayItem) => (i.block ?? i.template)?.category === 'training'

/**
 * Whether the tail of yesterday's slot (past midnight) is its task's row today.
 * Its task's own row is yesterday's — but an open task due before this day is
 * on this day's list too (overdue, `fetchTasksForDay`), so it would show twice:
 * in the schedule (the continuation) and under Anytime (owner, 27.11.2026: the
 * moved "Watch: X2 movie" twice). Then the continuation takes it. A task due ON
 * this day (a deadline today) keeps its own row; one not on the list (read by
 * id) stays yesterday's.
 */
export function continuationTakesTask(task: Pick<RowTask, 'status' | 'due_date'> | null, onDayList: boolean, day: string): boolean {
  return !!task && onDayList && taskState(task.status) === 'open' && !!task.due_date && task.due_date < day
}

/**
 * Whether a row on a past day is its task's old place: the task is still open
 * and due before today, so today's list carries it (overdue, `fetchTasksForDay`)
 * and that is its live row (owner, 27.11.2026: "Watch: X2 movie" on 25.11's
 * schedule and again on today's list read as a duplicate — "One truth! … if its
 * moved it is moved!"). It stays on its day as a record (NEVER_HIDES), as "On
 * today" with no tick of its own; Move to today moves the item itself
 * (items/useMoveItemToDay). A task due today or later is not carried. The rule is taskRules' (the week strip and
 * the header count with it).
 */
export const carriedToToday = carriedRule

/**
 * The day's rows. `tasks`: the day list (useDayTasks — open, done, cancelled);
 * `items`: the day schedule (buildDaySchedule); `linkedTasks`: the tasks of the
 * day's slots that are not on the day list (a slot on another day than its
 * task's date) — read by id, so a slot's row can still be ticked;
 * `repeatDays`: the repeat days the day read found (useDayTasks), whatever day
 * they closed on — a day ticked late or ahead is still its own day's state.
 */
export function buildDayRows<T extends RowTask>(input: {
  day:         string
  today:       string
  tasks:       { open: readonly T[]; done: readonly T[]; cancelled: readonly T[] }
  items:       readonly DayItem[]
  linkedTasks?: readonly T[]
  repeatDays?: readonly T[]
  /** D8: an item of an iPhone calendar the owner unticked (the marks' `hidden`, itemRules.hiddenByImport) is left
   *  out of the rows — a view rule over what was read, never a filter on a task query (NEVER_HIDES). */
  hidden?:     (ref: ItemRefs) => boolean
}): DayRows<T> {
  const { day, today, tasks, items } = input
  const dayList = [...tasks.open, ...tasks.done, ...tasks.cancelled]
  const onList = new Map(dayList.map(t => [t.id, t]))
  const linked = new Map((input.linkedTasks ?? []).map(t => [t.id, t]))
  // A repeat's day that is a task (156), by the repeat and the day.
  const byDay = new Map<string, T>()
  for (const t of [...(input.repeatDays ?? []), ...dayList, ...(input.linkedTasks ?? [])]) {
    if (t.schedule_block_id && t.occurrence_date) byDay.set(repeatDayKey(t.schedule_block_id, t.occurrence_date), t)
  }
  const placed = new Set<string>()
  const rows: DayRow<T>[] = []

  for (const i of items) {
    const timed = i.startHour >= 0
    const busy = timed && i.busy
    const base = {
      key: i.id, title: i.title,
      startHour: timed ? i.startHour : null,
      endHour: busy ? i.endHour : null,
      busy, spillover: i.spillover, carriesTask: false, carried: false, item: i, overlaps: false,
    }
    if (i.kind === 'recurring') {
      // A plan's day nobody edited on its own (those left the plan, 142) —
      // with its day's task when it has one (156): ONE row, the task's state.
      const task = (i.taskId ? onList.get(i.taskId) ?? linked.get(i.taskId) : null)
        ?? byDay.get(repeatDayKey(i.canonicalId, i.planDate)) ?? null
      if (task && !i.spillover) placed.add(task.id)
      rows.push({
        ...base, kind: isTraining(i) ? 'training' : 'repeat', task,
        state: repeatState(task, i.planDate, today),
        repeat: { scheduleBlockId: i.canonicalId, date: i.planDate, acted: false },
      })
      continue
    }
    const b = i.block
    const task = i.taskId ? onList.get(i.taskId) ?? linked.get(i.taskId) ?? null : null
    // An iPhone event over several days (D9): its row on each day it covers, with its task (tickable on each).
    const spanOf = b?.end_date ? spanDay(b, day) : null
    const span = spanOf && b ? { ...spanOf, last: spanLastDay(b) } : null
    // The tail of yesterday's slot is a continuation; the task's own row is yesterday's —
    // unless the task is on this day's list as an open overdue task: then the continuation is its row.
    // A span's later day is its task's row there too.
    const carriesTask = i.spillover && (span ? !!task : continuationTakesTask(task, !!task && onList.has(task.id), day))
    if (task && (!i.spillover || carriesTask)) placed.add(task.id)
    const status = task?.status ?? b?.task_status ?? null
    const repeat = b?.schedule_block_id && b.occurrence_date && i.taskId
      ? { scheduleBlockId: b.schedule_block_id, date: b.occurrence_date, acted: true }
      : null
    const kind: RowKind = isTraining(i) ? 'training' : repeat ? 'repeat' : i.taskId ? 'task' : 'slot'
    // A past day's slot whose task today's list carries: its old place, not a second live row.
    const carried = kind === 'task' && !i.spillover && carriedToToday(task, day, today, span?.last)
    // Missed is judged from the slot's day as it is now (a day moved forward
    // isn't missed); `repeat.date` stays the plan's own day (what a tick acts on).
    rows.push({
      ...base, kind, task, repeat, carriesTask, carried, span,
      state: !i.taskId ? null : repeat ? repeatState(task ?? (status ? { status } : null), b?.date ?? repeat.date, today)
        : taskState(status, kind === 'training' ? null : task?.closed_reason ?? b?.task_closed_reason),
    })
  }

  // Tasks with no slot on this day: at their time as a moment, else anytime.
  // A repeat's day whose projection isn't here (moved off its day, or the
  // repeat changed since) is still that repeat's day: its row and tick
  // (a training session keeps the task row — it routes to the session).
  for (const t of dayList) {
    if (placed.has(t.id)) continue
    const at = t.due_date === day && t.due_time ? hourOf(t.due_time) : null
    const ofRepeat = t.schedule_block_id && t.occurrence_date && !isTrainingTaskRow(t)
      ? { scheduleBlockId: t.schedule_block_id, date: t.occurrence_date, acted: true } : null
    rows.push({
      key: `task:${t.id}`, kind: ofRepeat ? 'repeat' : 'task', title: t.title, startHour: at, endHour: null, busy: false,
      spillover: false, carriesTask: false, task: t, item: null, repeat: ofRepeat, overlaps: false,
      carried: !ofRepeat && !isTrainingTaskRow(t) && carriedToToday(t, day, today),
      state: ofRepeat ? repeatState(t, t.due_date ?? t.occurrence_date!, today) : taskState(t.status, isTrainingTaskRow(t) ? null : t.closed_reason),
    })
  }

  // D8: an unticked iPhone calendar's items stay out of the view (their reads are untouched).
  if (input.hidden) {
    const hide = input.hidden
    const kept = rows.filter(r => !hide({
      taskId: r.task?.id ?? r.item?.taskId ?? null,
      blockId: r.item?.kind === 'block' ? r.item.canonicalId : null,
      scheduleBlockId: r.repeat?.scheduleBlockId ?? (r.item?.kind === 'recurring' ? r.item.canonicalId : null) ?? r.task?.schedule_block_id ?? null,
    }))
    rows.splice(0, rows.length, ...kept)
  }

  markOverlaps(rows)
  const timed = rows.filter(r => r.startHour !== null)
    .map((r, n) => ({ r, n }))
    .sort((a, b) => a.r.startHour! - b.r.startHour! || Number(b.r.spillover) - Number(a.r.spillover) || a.n - b.n)
    .map(x => x.r)
  const untimed = rows.filter(r => r.startHour === null)
  const anytime = untimed.filter(r => r.state === null || r.state === 'open' || r.state === 'missed')
  return {
    anytime,
    timed,
    done: untimed.filter(r => r.state === 'done'),
    cancelled: untimed.filter(r => r.state === 'skipped' || r.state === 'cancelled'),
  }
}

/** Spans that hold time share it: a skipped or cancelled one no longer takes its time. */
function markOverlaps(rows: DayRow<RowTask>[]) {
  const spans = rows.filter(r => r.busy && r.startHour !== null && r.endHour !== null && r.state !== 'skipped' && r.state !== 'cancelled')
  for (let a = 0; a < spans.length; a++) {
    for (let b = a + 1; b < spans.length; b++) {
      if (spans[a].startHour! < spans[b].endHour! && spans[a].endHour! > spans[b].startHour!) {
        spans[a].overlaps = true
        spans[b].overlaps = true
      }
    }
  }
}

/** The day's numbers for its header: open = the day list's open tasks plus the
 *  repeat days still to do on it (repeatsToDoOn), less the ones today's list
 *  carries (`carried`: a past day's open tasks due before today count on today,
 *  carriedToToday — the rows stay); done = the day list's. */
export function dayRowCounts(taskCounts: { open: number; done: number }, repeatsToDo: number, carried = 0): { open: number; done: number } {
  return { open: Math.max(0, taskCounts.open - carried) + repeatsToDo, done: taskCounts.done }
}

// ── Repeats in the week strip and the month ─────────────────────────────────

/** How many days of repeating plans start on `day` and nobody acted on yet
 *  (a day acted on is its own task and counts as a task). `asTasks`: the
 *  repeat days that are tasks already (repeatDayKeys — 156 makes each day's
 *  task on its day): they count as tasks, never twice. */
export function repeatDaysOn(templates: readonly RecurringBlockLike[], day: string, asTasks?: ReadonlySet<string>): number {
  return repeatDayTitlesOn(templates, day, asTasks).length
}

/** The titles of those repeat days (repeatDaysOn's own list) — what Personal → Month's Tasks line names. */
export function repeatDayTitlesOn(templates: readonly RecurringBlockLike[], day: string, asTasks?: ReadonlySet<string>): string[] {
  return projectRecurringBlocksForDay(day, templates)
    .filter(p => !p.spillover && !asTasks?.has(repeatDayKey(p.canonicalId, day))).map(p => p.title)
}

/**
 * Repeat days still to do on `day`: from today on. A day that passed without a
 * tick is missed — it stays on its day (the day view shows it), but it is no
 * longer "open": a count can't see a training day a workout already covered.
 * A day that is a task already (`asTasks`) is counted with the tasks.
 */
export function repeatsToDoOn(templates: readonly RecurringBlockLike[], day: string, today: string, asTasks?: ReadonlySet<string>): number {
  return day < today ? 0 : repeatDaysOn(templates, day, asTasks)
}

/** Repeat days still to do between `from` and `to` (inclusive, yyyy-MM-dd). */
export function repeatsToDoBetween(templates: readonly RecurringBlockLike[], from: string, to: string, today: string, asTasks?: ReadonlySet<string>): number {
  let n = 0
  const days = dayNumber(to) - dayNumber(from)
  for (let d = 0; d <= days; d++) n += repeatsToDoOn(templates, addDaysIso(from, d), today, asTasks)
  return n
}
