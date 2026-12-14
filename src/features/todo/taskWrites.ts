// What a task write looks like before and after the database answers — pure,
// so scripts/verify-delete-flow.cjs can check it. useTodos patches every
// cached list with applyTaskPatch at once (the tick shows on the tap), then
// replaces it with the row the write returned, and says taskUpdateMessage.
import { localDayOf } from '../../shared/utils/dateUtils'
import { isTrainingTask } from './taskRules'
import type { Task, UpdateTaskInput } from './types'

// The task as the user sees it right after an action, before the database
// answers: the same rules the database applies (completed_at, migration 129;
// a closed task leaves the focus, migration 143). The write's own answer then
// replaces it, and a failed write puts the old one back.
export function applyTaskPatch(task: Task, patch: UpdateTaskInput, now: string): Task {
  const next = { ...task, ...patch } as Task
  if (patch.status !== undefined && patch.status !== task.status) {
    const closed = patch.status === 'done' || patch.status === 'cancelled'
    next.completed_at = closed ? now : null
    if (closed) next.is_focused = false
  }
  return next
}

/** What a task edit tells the user (the result of the action, not a re-read). */
export function taskUpdateMessage(patch: UpdateTaskInput): string {
  const keys = Object.keys(patch).filter(k => k !== 'updated_at')
  if (patch.status === 'cancelled') return 'Task cancelled'
  if (patch.status === 'done') return 'Task done'
  if (patch.is_focused === true) return patch.status === 'in_progress' ? 'In focus · started' : 'Added to focus'
  if (patch.is_focused === false && keys.length === 1) return 'Removed from focus'
  if (patch.status === 'open') return 'Task reopened'
  if (patch.status === 'in_progress') return 'Task started'
  if (patch.status === 'waiting') return patch.waiting_for ? `Waiting for ${patch.waiting_for}` : 'Task waiting'
  if (patch.google_tasklist_id !== undefined && keys.length === 1) return 'Moved to the other list'
  if (patch.google_sync_enabled !== undefined && keys.length === 1) return patch.google_sync_enabled ? 'Syncing with Google Tasks' : 'No longer on Google Tasks'
  return 'Task saved'
}

/**
 * The days a done task's Done on may name (owner, 07.12.2026: "Today, change later" — the tick stays today, and the
 * item screen changes the day afterwards): from the local day it was made to today. Never a future day (migration 219
 * refuses a future close for every writer); a task made "in the future" by a clock error gets today alone.
 */
export function doneOnBounds(task: Pick<Task, 'created_at'>, today: string): { min: string; max: string } {
  const made = localDayOf(task.created_at)
  return { min: made && made < today ? made : today, max: today }
}

/**
 * The close time for a new Done on day: the same local time of day as the tick, on that day — kept between the task's
 * making and now (today's day with an evening tick from an earlier day would otherwise be in the future).
 */
export function doneAtOnDay(task: Pick<Task, 'completed_at' | 'created_at'>, day: string, now: Date): string {
  const base = task.completed_at ? new Date(task.completed_at) : now
  const [y, m, d] = day.split('-').map(Number)
  const at = new Date(base)
  at.setFullYear(y, m - 1, d)
  const made = task.created_at ? new Date(task.created_at) : null
  const kept = at > now ? now : made && !Number.isNaN(made.getTime()) && at < made && made <= now ? made : at
  return kept.toISOString()
}

/** A task's slot as the late tick reads it: its day, and the last day of an iPhone event over several days (220, D9). */
export interface SlotDays { date: string; end_date?: string | null }

/**
 * The day a tick that came late may date itself to (owner, 14.12.2026: "if I have completed a task on some day but it
 * was a task from 2 days ago maybe i did that 2 days ago and forgot to mark. need a solution quick simple."): the done
 * task's own day — its slot's day (an event over several days: its last day), else its due day — when that is before
 * `today` and the tick closed it today. The tick itself stays "done today" (owner, 07.12.2026: "Today, change later");
 * the Done toast only offers this day, and Done on (`useTaskActions().setDoneOn`) writes it. Null for a repeat's day
 * and a training session (their own actions), a day before the task was made (Done on's limit, `doneOnBounds`) and a
 * task whose day is today or later.
 */
export function lateTickDay(
  task: Pick<Task, 'status' | 'due_date' | 'completed_at' | 'created_at' | 'source_type' | 'hevy_routine_id'> & Partial<Pick<Task, 'schedule_block_id' | 'occurrence_date'>>,
  slot: SlotDays | null,
  today: string,
): string | null {
  if (task.status !== 'done' || isTrainingTask(task) || (task.schedule_block_id && task.occurrence_date)) return null
  if (localDayOf(task.completed_at) !== today) return null
  const own = slot ? (slot.end_date && slot.end_date > slot.date ? slot.end_date : slot.date) : task.due_date
  if (!own || own >= today) return null
  return own >= doneOnBounds(task, today).min ? own : null
}
