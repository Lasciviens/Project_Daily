import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import { batchRead } from '../../../shared/query/batchRead'
import type {
  ScheduleBlock, TimeBlock, CreateTimeBlockInput, UpdateTimeBlockInput,
} from '../types'
import type { Task } from '../../todo/types'


export async function fetchScheduleBlocks(): Promise<ScheduleBlock[]> {
  const { data, error } = await supabase
    .from('schedule_blocks')
    .select('*')
    .order('start_time', { ascending: true })
  if (error) throw error
  return data ?? []
}

const isMissingColumn = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST204' || e.code === '42703' || /column .* does not exist|could not find the '.*' column/i.test(e.message ?? '')

/** One repeating plan, read fresh (never cached). `.single()` — a missing row is an error, not "no plan". */
export async function fetchScheduleBlock(id: string): Promise<ScheduleBlock> {
  const { data, error } = await supabase.from('schedule_blocks').select('*').eq('id', id).single()
  if (error) throw error
  return data
}

// A block's task state rides along (not kept as an embed): a training
// session's row shows Done / Skipped / Missed from the same facts as its
// popup (training/plan/sessionState).
type TaskEmbed = {
  task: {
    status: TimeBlock['task_status']; hevy_workout_id?: string | null; hevy_routine_id?: string | null
    closed_reason?: string | null; first_plan_date?: string | null
  } | null
}
const withTaskState = ({ task, ...b }: TimeBlock & TaskEmbed): TimeBlock => ({
  ...b, task_status: task?.status ?? null, task_workout_id: task?.hevy_workout_id ?? null, task_routine_id: task?.hevy_routine_id ?? null,
  task_closed_reason: task?.closed_reason ?? null, task_first_plan_date: task?.first_plan_date ?? null,
})
const TASK_EMBED = '*, task:tasks(status, hevy_workout_id, hevy_routine_id, closed_reason, first_plan_date)'
// Before migration 167 tasks has no first_plan_date: one retry without it.
// Remove once 167 has run (it ships with this read).
const TASK_EMBED_BEFORE_167 = '*, task:tasks(status, hevy_workout_id, hevy_routine_id, closed_reason)'
async function withTaskEmbed<T>(read: (select: string) => PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>): Promise<T | null> {
  let { data, error } = await read(TASK_EMBED)
  if (error && isMissingColumn(error)) ({ data, error } = await read(TASK_EMBED_BEFORE_167))
  if (error) throw error
  return data
}

/** One block with its task's state, read fresh (null when it is gone). */
export async function fetchTimeBlockWithTask(id: string): Promise<TimeBlock | null> {
  const data = await withTaskEmbed(select => supabase.from('time_blocks').select(select).eq('id', id).maybeSingle())
  return data ? withTaskState(data as unknown as TimeBlock & TaskEmbed) : null
}

type BlockQuery = ReturnType<ReturnType<typeof supabase.from>['select']>

/** The slots of the days `where` picks, in time order, each with its task's state. */
async function blocksOn(where: (q: BlockQuery) => BlockQuery): Promise<TimeBlock[]> {
  const data = await withTaskEmbed(select => where(supabase.from('time_blocks').select(select))
    .order('start_time', { ascending: true, nullsFirst: false }))
  return ((data ?? []) as unknown as (TimeBlock & TaskEmbed)[]).map(withTaskState)
}

/** A day's slots. A week's days are read ahead together (usePrefetchWeek): the days asked at the same moment go out
 *  as one request and each gets its own rows (shared/query/batchRead) — the merged request only names more days. */
const readBlocksOn = batchRead<string, TimeBlock>({
  id: day => day,
  one: day => blocksOn(q => q.eq('date', day)),
  many: (days, limit) => blocksOn(q => q.in('date', [...days]).limit(limit)),
  owns: (block, day) => block.date === day,
  maxKeys: 31,
})

export async function fetchTimeBlocks(dateStr: string): Promise<TimeBlock[]> {
  return readBlocksOn(dateStr)
}

/** iPhone events over several days (220, D9) that started before `dateStr` and still cover it: the day plan shows
 *  them on each day (a read that only adds rows — the day's own read stays as it was). A database without 220 has none. */
export async function fetchSpanBlocks(dateStr: string): Promise<TimeBlock[]> {
  try {
    const data = await withTaskEmbed(select => supabase
      .from('time_blocks')
      .select(select)
      .lt('date', dateStr)
      .gte('end_date', dateStr)
      .order('date', { ascending: true }))
    return ((data ?? []) as unknown as (TimeBlock & TaskEmbed)[]).map(withTaskState)
  } catch (e) {
    if (isMissingColumn(e as { code?: string; message?: string })) return []
    throw e
  }
}

/** The last day of each open span from `today` on (220, D9: an iPhone event over several days): its task is not
 *  overdue while the span lasts (taskRules.isOverdueOn's `lastDay`). Narrow columns; none before 220. */
export async function fetchOpenSpans(today: string): Promise<Pick<TimeBlock, 'task_id' | 'date' | 'start_time' | 'duration_minutes' | 'end_date'>[]> {
  const { data, error } = await supabase
    .from('time_blocks')
    .select('task_id, date, start_time, duration_minutes, end_date')
    .gte('end_date', today)
    .not('task_id', 'is', null)
    .limit(1000)
  if (error) {
    if (isMissingColumn(error)) return []
    throw error
  }
  return (data ?? []) as Pick<TimeBlock, 'task_id' | 'date' | 'start_time' | 'duration_minutes' | 'end_date'>[]
}

export async function fetchTimeBlock(id: string): Promise<TimeBlock | null> {
  const { data, error } = await supabase.from('time_blocks').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data
}

// At most one block per task (partial unique index, migration 077).
export async function fetchTimeBlockByTaskId(taskId: string): Promise<TimeBlock | null> {
  const { data, error } = await supabase.from('time_blocks').select('*').eq('task_id', taskId).maybeSingle()
  if (error) throw error
  return data
}

// All training-category blocks within a date range (inclusive) — used by the
// Training calendar to show planned/future sessions.
export async function fetchTrainingBlocksRange(from: string, to: string): Promise<TimeBlock[]> {
  const data = await withTaskEmbed(select => supabase
    .from('time_blocks')
    .select(select)
    .eq('category', 'training')
    .gte('date', from)
    .lte('date', to)
    .order('date', { ascending: true }))
  // The linked task's status rides along so a trained session (its task done,
  // migration 141) stops being "next"; the embed itself is not kept.
  return ((data ?? []) as unknown as (TimeBlock & TaskEmbed)[]).map(withTaskState)
}

/** The columns of a slot's task the calendar counts it by (monthLines.calendarTaskCounts), and its title for the
 *  month's Upcoming list (a slotted task the range's task read doesn't hold). */
const MONTH_SLOT_TASK = 'id, title, status, due_date, due_time, completed_at, closed_reason, source_type, hevy_routine_id, schedule_block_id, occurrence_date'
export type MonthSlotTask = Pick<Task, 'id' | 'title' | 'status' | 'due_date' | 'due_time' | 'completed_at' | 'closed_reason' | 'source_type' | 'hevy_routine_id' | 'schedule_block_id' | 'occurrence_date'>

/** A slot as the calendars count it: its day, its start (null: no time), its kind and its task (a task with a time
 *  counts on the Tasks line — the month and the week strip, monthLines.timedEntriesByDay). */
export type MonthSlot = Pick<TimeBlock, 'id' | 'date' | 'category' | 'task_id'> & {
  /** The slot's own title — the month's Plans line names it (owner, 11.12.2026: "better naming"). */
  title?: string | null
  start_time: string | null
  task: MonthSlotTask | null
  /** 220 (D9): an iPhone event over several days — counted on each day it covers (monthLines.timedEntriesByDay). */
  duration_minutes?: number
  end_date?: string | null
}

/** Every slot from `from` to `to` (inclusive), narrow columns, read in pages
 *  (PostgREST answers at most 1 000 rows a request). One read for a month. */
export async function fetchTimeBlocksRange(from: string, to: string): Promise<MonthSlot[]> {
  const PAGE = 1000
  const out: MonthSlot[] = []
  // 220: a span's length and last day ride along (an older database without end_date: the columns before it).
  let cols = `id, date, title, category, task_id, start_time, duration_minutes, end_date, task:tasks(${MONTH_SLOT_TASK})`
  for (let start = 0; ; start += PAGE) {
    let { data, error } = await supabase
      .from('time_blocks')
      .select(cols)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('id', { ascending: true })
      .range(start, start + PAGE - 1)
    if (error && isMissingColumn(error) && cols.includes('end_date')) {
      cols = `id, date, title, category, task_id, start_time, task:tasks(${MONTH_SLOT_TASK})`
      ;({ data, error } = await supabase.from('time_blocks').select(cols).gte('date', from).lte('date', to)
        .order('date', { ascending: true }).order('id', { ascending: true }).range(start, start + PAGE - 1))
    }
    if (error) throw error
    out.push(...((data ?? []) as unknown as MonthSlot[]))
    if (!data || data.length < PAGE) break
  }
  if (!cols.includes('end_date')) return out
  // Spans that started before the range and still cover it (D9): a read that only adds rows.
  const { data, error } = await supabase
    .from('time_blocks')
    .select(cols)
    .lt('date', from)
    .gte('end_date', from)
    .order('date', { ascending: true })
    .limit(PAGE)
  if (error) throw error
  return [...((data ?? []) as unknown as MonthSlot[]), ...out]
}

/** A training repeat's day that is a task on its day with no slot (156): what
 *  the Training views pair with that day's projection, so it reads as the
 *  task says (done, skipped, missed) — never from the date alone. */
export interface TrainingDayTask {
  id: string
  status: NonNullable<TimeBlock['task_status']>
  closed_reason: string | null
  hevy_workout_id: string | null
  hevy_routine_id: string | null
  schedule_block_id: string
  occurrence_date: string
  first_plan_date?: string | null
  /** The task's own title: a past day keeps the name it had, even after the template is renamed. */
  title?: string | null
}

export async function fetchTrainingDayTasks(from: string, to: string): Promise<TrainingDayTask[]> {
  const cols = 'id, title, status, closed_reason, hevy_workout_id, hevy_routine_id, schedule_block_id, occurrence_date'
  const read = (select: string) => supabase
    .from('tasks')
    .select(select)
    .not('schedule_block_id', 'is', null)
    .gte('occurrence_date', from)
    .lte('occurrence_date', to)
    .or('hevy_routine_id.not.is.null,source_type.eq.training_session')
  let { data, error } = await read(`${cols}, first_plan_date`)
  // Before migration 167 (no first_plan_date); remove once 167 has run.
  if (error && isMissingColumn(error)) ({ data, error } = await read(cols))
  if (error) {
    if (isMissingColumn(error)) return [] // before 156: a repeat's day is no task
    throw error
  }
  return (data ?? []) as unknown as TrainingDayTask[]
}

export async function createTimeBlock(input: CreateTimeBlockInput): Promise<TimeBlock> {
  const user = await requireUser()
  const { data, error } = await supabase
    .from('time_blocks')
    .insert({ ...input, user_id: user.id, color: input.color ?? 'accent' })
    .select()
    .single()
  if (error) throw error
  return data
}

/** A one-off block's change. Its Apple Calendar event follows through the queue its triggers fill (173–175). */
export async function updateTimeBlock(id: string, patch: UpdateTimeBlockInput): Promise<void> {
  const { error } = await supabase
    .from('time_blocks')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}
