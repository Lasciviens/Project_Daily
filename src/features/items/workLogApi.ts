// The work log's database calls (migration 222). Every write is ONE RPC with the caller's rights; the caller never names
// the task a trip logs (the database finds the day's work item). A database without 222 answers the named error.
import { supabase } from '../../integrations/supabase/client'
import { fetchRepeatDayTaskId } from './itemApi'
import { fetchTaskById } from '../todo/api/tasksApi'
import type { ItemDetails } from './categoryDetails'
import type { Task } from '../todo/types'

export const WORK_LOG_NOT_MIGRATED = 'The work log needs migration 222 — migration 222 not applied yet.'

interface PgError { code?: string; message?: string }
const isMissingRpc = (e: PgError | null | undefined) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''))
const rpcError = (e: PgError, fallback: string) => new Error(isMissingRpc(e) ? WORK_LOG_NOT_MIGRATED : e.message || fallback)

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** app_work_trip's answer: what it wrote on which task, and what was there before (for Undo). */
export interface WorkTripAnswer {
  taskId: string
  title: string | null
  day: string
  direction: 'to' | 'from'
  /** The trip's time as stored (HH:MM, Oslo). */
  time: string
  where: string | null
  before: unknown
  after: unknown
}

export async function logWorkTrip(input: { day: string; direction: 'to' | 'from'; at: string }): Promise<WorkTripAnswer> {
  const { data, error } = await supabase.rpc('app_work_trip', { p_day: input.day, p_direction: input.direction, p_at: input.at })
  if (error) throw rpcError(error, 'The trip could not be logged')
  const r = obj(data)
  const taskId = str(r.taskId)
  if (!taskId) throw new Error('The trip could not be logged')
  return {
    taskId, title: str(r.title), day: str(r.day) ?? input.day, direction: r.direction === 'from' ? 'from' : 'to',
    time: str(r.time) ?? '', where: str(r.where), before: r.before ?? null, after: r.after ?? null,
  }
}

/** Undo of a logged trip: the details put back only while they are still what the trip wrote. */
export async function undoWorkTrip(a: Pick<WorkTripAnswer, 'taskId' | 'before' | 'after'>): Promise<boolean> {
  const { data, error } = await supabase.rpc('app_work_trip_undo', { p_task: a.taskId, p_after: a.after, p_before: a.before })
  if (error) throw rpcError(error, 'The trip could not be undone')
  return obj(data).changed === true
}

/** One day of a repeat: its category add-on fields only (no split — the series keeps the day). */
export async function saveRepeatDayDetails(input: { scheduleBlockId: string; date: string; details: ItemDetails | null }): Promise<{ taskId: string | null }> {
  const { data, error } = await supabase.rpc('app_repeat_day_details', {
    p_plan: input.scheduleBlockId, p_day: input.date, p_details: input.details,
  })
  if (error) throw rpcError(error, 'The day could not be saved')
  return { taskId: str(obj(data).taskId) }
}

/** The task a repeat's day already is (156: made on its day, or 142's split), or null — read for its sheet. */
export async function fetchRepeatDayTask(scheduleBlockId: string, date: string): Promise<Task | null> {
  const id = await fetchRepeatDayTaskId(scheduleBlockId, date)
  return id ? fetchTaskById(id) : null
}

export const JOB_NOT_MIGRATED = 'My job needs migration 225 — migration 225 not applied yet.'

/** My job (225): marks the Work repeat as the job (the account's other job loses the mark) or takes the mark off. The
 *  answer names the job there was before, for Undo. */
export async function setJobPlan(input: { planId: string; on: boolean }): Promise<{ was: boolean; previous: string | null }> {
  const { data, error } = await supabase.rpc('app_set_job', { p_plan: input.planId, p_on: input.on })
  if (error) throw new Error(isMissingRpc(error) ? JOB_NOT_MIGRATED : error.message || 'Your job could not be saved')
  const r = obj(data)
  return { was: r.was === true, previous: str(r.previous) }
}

/** The day as app_job_day_answer read it or left it (227): Undo puts back exactly this. */
export interface JobDayState { status: string; closedReason: string | null; completedAt: string | null; details: unknown }
export interface JobDayAnswer { taskId: string; changed: boolean; before: JobDayState | null; after: JobDayState }

const JOB_ANSWER_NOT_MIGRATED = 'The job day needs migration 227 — not applied yet.'

/** The job day's answer (227), one transaction: ticked (home, office) or skipped (leave) with its Where and reason.
 *  `doneOn` dates a tick to that day (null: the tick's own "today"). */
export async function answerJobDay(input: { scheduleBlockId: string; date: string; answer: 'home' | 'office' | 'leave'; why?: string; doneOn?: string | null }): Promise<JobDayAnswer> {
  const { data, error } = await supabase.rpc('app_job_day_answer', {
    p_plan: input.scheduleBlockId, p_day: input.date, p_answer: input.answer, p_why: input.why ?? null, p_done_on: input.doneOn ?? null,
  })
  if (error) throw new Error(isMissingRpc(error) ? JOB_ANSWER_NOT_MIGRATED : error.message || 'The answer could not be saved')
  const r = obj(data)
  const taskId = str(r.taskId)
  if (!taskId) throw new Error('The answer could not be saved')
  const state = (v: unknown): JobDayState | null => {
    const o = obj(v)
    return typeof o.status === 'string' ? { status: o.status, closedReason: str(o.closedReason), completedAt: str(o.completedAt), details: o.details ?? null } : null
  }
  const after = state(r.after)
  if (!after) throw new Error('The answer could not be saved')
  return { taskId, changed: r.changed === true, before: state(r.before), after }
}

/** Its Undo (227): the day put back exactly as the answer read it, only while it still holds what the answer wrote. */
export async function undoJobDay(input: { scheduleBlockId: string; date: string; before: JobDayState | null; after: JobDayState }): Promise<JobDayUndone> {
  const { data, error } = await supabase.rpc('app_job_day_undo', {
    p_plan: input.scheduleBlockId, p_day: input.date, p_before: input.before, p_after: input.after,
  })
  if (error) throw new Error(isMissingRpc(error) ? JOB_ANSWER_NOT_MIGRATED : error.message || 'The answer could not be undone')
  const r = obj(data)
  return { changed: r.changed === true, status: str(r.status), missed: r.missed === true }
}

/** What app_job_day_undo did, and what the day is now (227): its toast says it from these. */
export interface JobDayUndone { changed: boolean; status: string | null; missed: boolean }
