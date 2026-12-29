// THE task rules — what is open, when a task was closed, which day it belongs
// to and how it counts. Pure (date-fns + type imports only), checked by
// scripts/verify-task-model.cjs.
//
// Before this (owner, 12.10.2026: "the same thing reads differently on every
// page") Daily, Home and Work each counted on their own: Daily's day pane left
// Waiting tasks out of "open" and showed Done for 24 hours, Daily's rail
// counted every done task ever, Home counted what was closed today, and Work
// read "done today" off updated_at, which any sync or reorder moves. Every
// surface now asks this module.

import { localDayOf, todayStr, tomorrowStr } from '../../shared/utils/dateUtils'
import { formatDate } from '../../shared/utils/dateFormat'
import type { Task, TaskSection, LiveTaskSection, TaskStatus } from './types'

/** Still to do: open, in progress or waiting. */
export const OPEN_STATUSES: readonly TaskStatus[] = ['open', 'in_progress', 'waiting']

export function isOpenTask(task: Pick<Task, 'status'>): boolean {
  return OPEN_STATUSES.includes(task.status)
}

/** Done or cancelled. */
export function isClosedTask(task: Pick<Task, 'status'>): boolean {
  return task.status === 'done' || task.status === 'cancelled'
}

/**
 * The local day a task was closed (done or cancelled), or null while it is
 * open. `completed_at` is stamped by the database for every writer (migration
 * 129), never `updated_at`: any write moves that one (a Google sync, a
 * reorder), which is how an old finished task used to come back as
 * "finished today".
 */
export function closedDay(task: Pick<Task, 'status' | 'completed_at'>): string | null {
  return isClosedTask(task) ? localDayOf(task.completed_at) : null
}

/** Closed on this local calendar day (yyyy-MM-dd) — what "done today" means everywhere. */
export function closedOn(task: Pick<Task, 'status' | 'completed_at'>, day: string): boolean {
  return closedDay(task) === day
}

/** An open task is overdue once its due_date has passed (`today` given, for pure callers). `lastDay`: an iPhone event
 *  over several days (220, D9 — itemRules.spanLastDay): its task's due is its first day, and it is never overdue while
 *  today is on or before its last day. */
export function isOverdueOn(task: Pick<Task, 'status' | 'due_date'>, today: string, lastDay?: string | null): boolean {
  return !!task.due_date && isOpenTask(task) && task.due_date < today && !(lastDay && lastDay >= today)
}

/**
 * Whether a row offers Move to today (owner, 27.11.2026: "One truth! … if its moved it is moved!"): an overdue
 * one-off item. A training session moves through its own Move…, and a repeat's day is never carried over (156).
 */
export function movesToToday(
  task: Pick<Task, 'status' | 'due_date' | 'source_type' | 'hevy_routine_id'> & Partial<Pick<Task, 'schedule_block_id' | 'occurrence_date'>>,
  today: string,
  lastDay?: string | null,
): boolean {
  return isOverdueOn(task, today, lastDay) && !isTrainingTask(task) && !(task.schedule_block_id && task.occurrence_date)
}

/** isOverdueOn against the clock — safe to pass to `.filter` (one argument). */
export function isOverdue(task: Pick<Task, 'status' | 'due_date'>): boolean {
  return isOverdueOn(task, todayStr())
}

type DayFields = Pick<Task, 'status' | 'completed_at' | 'due_date' | 'section'>
type OrderFields = Partial<Pick<Task, 'sort_order' | 'created_at'>>

/**
 * Is this task part of `day`'s list (Daily's day pane, Home's tasks card and
 * brief)? The week strip and the month count only the ones with a time
 * (daily/monthLines.timedEntriesByDay).
 * - due that day;
 * - closed that day (done or cancelled — so what you finished shows where you
 *   finished it, whatever its section or due date);
 * - on today only, every open task that is overdue, whatever its section,
 *   and an undated task parked in the Today section (it IS today's work —
 *   an undated Google import is filed there, migration 148).
 */
export function onDay(task: DayFields, day: string, today: string): boolean {
  if (task.due_date === day) return true
  if (closedDay(task) === day) return true
  if (day === today && isOpenTask(task)) {
    if (!task.due_date) return task.section === 'today'
    return task.due_date < today
  }
  return false
}

export interface TaskCounts {
  /** Open, in progress and waiting. */
  open:       number
  todo:       number
  inProgress: number
  waiting:    number
  overdue:    number
  /** Closed as done on the day. */
  done:       number
  /** Closed as cancelled on the day (never part of a total). */
  cancelled:  number
}

/** Counts over any list: open ones by status, closed ones only when closed on `day`. */
/** `lastDayOf`: an iPhone event over several days (220, D9) — never overdue while it lasts (Work's counts). */
export function countTasks<T extends DayFields>(tasks: readonly T[], day: string, today: string, lastDayOf?: (t: T) => string | null): TaskCounts {
  const c: TaskCounts = { open: 0, todo: 0, inProgress: 0, waiting: 0, overdue: 0, done: 0, cancelled: 0 }
  for (const t of tasks) {
    if (isOpenTask(t)) {
      c.open++
      if (t.status === 'open') c.todo++
      else if (t.status === 'in_progress') c.inProgress++
      else c.waiting++
      if (isOverdueOn(t, today, lastDayOf?.(t))) c.overdue++
    } else if (closedDay(t) === day) {
      if (t.status === 'done') c.done++
      else c.cancelled++
    }
  }
  return c
}

/**
 * For grouping only: a task ticked a moment ago (`held`, useTickHold) counts as still open, so it keeps its group and its
 * place in it while its tick is seen. The row itself draws the real task (`realTasks`), and counts use the real list.
 */
export function inOldPlace<T extends Pick<Task, 'id' | 'status' | 'completed_at'>>(tasks: readonly T[], held: ReadonlySet<string>): readonly T[] {
  if (held.size === 0) return tasks
  return tasks.map(t => (t.status === 'done' && held.has(t.id) ? { ...t, status: 'open' as const, completed_at: null } : t))
}

export interface DayTasks<T extends DayFields = Task> {
  /** Still to do, overdue first, then in their own order. */
  open:      T[]
  done:      T[]
  cancelled: T[]
  counts:    TaskCounts
}

/** One day's list, split the one way every surface shows it. Open ones:
 *  overdue first, then by their own order (sort_order, newest first). */
export function dayTasks<T extends DayFields & OrderFields>(tasks: readonly T[], day: string, today: string): DayTasks<T> {
  const mine = tasks.filter(t => onDay(t, day, today))
  const open = mine.filter(isOpenTask)
    .map((t, i) => ({ t, i, late: isOverdueOn(t, today) ? 0 : 1 }))
    .sort((a, b) => a.late - b.late
      || (a.t.sort_order ?? Number.MAX_SAFE_INTEGER) - (b.t.sort_order ?? Number.MAX_SAFE_INTEGER)
      || (b.t.created_at ?? '').localeCompare(a.t.created_at ?? '')
      || a.i - b.i)
    .map(x => x.t)
  return {
    open,
    done: mine.filter(t => t.status === 'done' && closedDay(t) === day),
    cancelled: mine.filter(t => t.status === 'cancelled' && closedDay(t) === day),
    counts: countTasks(mine, day, today),
  }
}

/** The order of the full task list (fetchAllTasks reads it in id pages and
 *  sorts here): due date first, undated last; then sort_order, unset last;
 *  then id. */
export function compareByDueThenOrder(
  a: Pick<Task, 'id' | 'due_date' | 'sort_order'>, b: Pick<Task, 'id' | 'due_date' | 'sort_order'>,
): number {
  if (a.due_date !== b.due_date) {
    if (!a.due_date) return 1
    if (!b.due_date) return -1
    return a.due_date < b.due_date ? -1 : 1
  }
  const ao = a.sort_order ?? null, bo = b.sort_order ?? null
  if (ao !== bo) {
    if (ao === null) return 1
    if (bo === null) return -1
    return ao - bo
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export interface TaskGroups<T> {
  overdue:  T[]
  /** A live window: started, deadline still ahead (migration 069). */
  openNow:  T[]
  today:    T[]
  upcoming: T[]
  noDate:   T[]
  done:     T[]
}

/**
 * Daily's Tasks tab: every open task in one group, and what was done today.
 * Today is the day pane's own list (onDay) — an undated task in the Today
 * section is today's, not "No date". The last day of a window is Today (on
 * its due date the deadline is what matters), so Open now only ever takes
 * rows from Upcoming and nothing shows twice.
 */
export function taskGroups<T extends DayFields & Pick<Task, 'start_date'> & Pick<Task, 'id'>>(
  tasks: readonly T[], today: string, lastDayOf?: (taskId: string) => string | null,
): TaskGroups<T> {
  const open = tasks.filter(isOpenTask)
  const openNow = (t: T) => !!t.start_date && !!t.due_date && t.start_date <= today && t.due_date > today
  // An iPhone event over several days (220) that is still on is today's, never overdue.
  const late = (t: T) => isOverdueOn(t, today, lastDayOf?.(t.id))
  return {
    overdue:  open.filter(late),
    openNow:  open.filter(openNow),
    today:    open.filter(t => onDay(t, today, today) && !late(t)),
    upcoming: open.filter(t => !!t.due_date && t.due_date > today && !openNow(t)),
    noDate:   open.filter(t => !t.due_date && !onDay(t, today, today)),
    done:     tasks.filter(t => t.status === 'done' && closedOn(t, today)),
  }
}

/**
 * The section a task added on `day` goes to: Today for today, Backlog for any
 * other day — never the retired Tomorrow / This week. A dated task sits on its
 * due day by its date (onDay), whatever its section; and Backlog keeps a future
 * task out of today's server-side lists (`section.eq.today` in phone-gateway,
 * push-send), exactly as Tomorrow / This week did.
 */
export function sectionForDay(day: string, today: string): LiveTaskSection {
  return day === today ? 'today' : 'backlog'
}

/**
 * An old row's section as the planner shows and saves it: the retired
 * Tomorrow / This week read as Backlog (the row keeps its date, so it stays on
 * its day), every other section as it is.
 */
export function liveSection(section: TaskSection): LiveTaskSection {
  return section === 'tomorrow' || section === 'this_week' ? 'backlog' : section
}

/**
 * A task on a past day that today's list carries (owner, 27.11.2026: "One truth! … if its moved it is moved!"): still
 * open and due before today, so its live row and its count are today's. Its old day still lists it (NEVER_HIDES is
 * about rows) as "On today", and never counts it as open there.
 */
export function carriedToToday(task: Pick<Task, 'status' | 'due_date'> | null | undefined, day: string, today: string, lastDay?: string | null): boolean {
  return !!task && day < today && isOverdueOn(task, today, lastDay)
}

/** Focus (Work's strip) is for work still to do; a closed task leaves it. */
export function isFocusedOpen(task: Pick<Task, 'status' | 'is_focused'>): boolean {
  return task.is_focused && isOpenTask(task)
}

// Smart due label: "3d overdue" / "Today" / "Tomorrow" / "12.08.2026" — a closed task is never overdue, its past day is a date
export function dueLabel(task: Task): { text: string; urgent: boolean } | null {
  if (!task.due_date) return null
  const today = todayStr()
  if (task.due_date < today && isOpenTask(task)) {
    const days = Math.round((new Date(today).getTime() - new Date(task.due_date).getTime()) / 86_400_000)
    return { text: days === 1 ? '1d overdue' : `${days}d overdue`, urgent: true }
  }
  if (task.due_date === today) return { text: 'Today', urgent: true }
  if (task.due_date === tomorrowStr()) return { text: 'Tomorrow', urgent: false }
  return {
    text: formatDate(task.due_date),
    urgent: false,
  }
}

/** A planned training session: linked to a Hevy routine (migration 141) or planned from one. */
export function isTrainingTask(task: Pick<Task, 'source_type' | 'hevy_routine_id'>): boolean {
  return !!task.hevy_routine_id || task.source_type === 'training_session'
}
