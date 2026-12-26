import { useCallback, useMemo } from 'react'
import { queryOptions, useQuery } from '@tanstack/react-query'
import {
  fetchScheduleBlocks,
  fetchOpenSpans,
  fetchSpanBlocks,
  fetchTimeBlocks,
  fetchTimeBlock,
  fetchTimeBlockByTaskId,
  fetchTimeBlocksRange,
  fetchTrainingBlocksRange,
  fetchTrainingDayTasks,
  updateTimeBlock,
} from '../api/scheduleApi'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { BLOCK_EVENT_RESET, SERIES_EVENT_RESET } from '../../calendar/areas/restoreResets'
import { drainICloudSoon } from '../../calendar/areas/appleAreas'
import { qk, STALE } from '../../../shared/query'
import { toast } from '../../../app/store'
import { formatDate } from '../../../shared/utils/dateFormat'
import { repeatDayKeys, repeatDayTitlesOn, repeatDaysOn, repeatsToDoOn } from '../dayItems'
import { spanLastDay } from '../../items/itemRules'
import { TASK_GOOGLE_RESET, useDayTasks } from '../../todo/hooks/useTodos'
import type { Task } from '../../todo/types'
import type { UpdateTimeBlockInput } from '../types'
import { useTodayStr } from '../../../shared/hooks/useToday'

/** The repeats' read (one for every caller: the job day's question waits on it before a tick, 225). */
export const scheduleBlocksQuery = () => queryOptions({
  queryKey: qk.schedule.templates(),
  queryFn:  fetchScheduleBlocks,
  staleTime: STALE.long,
})

export function useScheduleBlocks() {
  return useQuery(scheduleBlocksQuery())
}

/**
 * Days of repeating plans in the week strips and the month (owner, 15.10.2026:
 * the counts and dots include repeats) — the ones with a time only: a repeat
 * with no time (155's all-day series) is an Anytime row of its day, and a
 * calendar day counts only what has a time (owner, 07.12.2026: "Every task
 * without a time" stays off the calendar; monthLines.timedEntriesByDay). A day
 * already acted on is its own task and counts as one; so is a day whose task
 * was made on its day (156) — `tasks`: the range the caller reads (and today's
 * list), so no day counts twice. A past day nobody ticked is missed — on its
 * day, not open. `timedPlans`: the repeats with a time, id → start (their days'
 * tasks count at that time); `ready`: the repeats and today's list have answered.
 */
export function useRepeatDays(tasks: readonly Task[] = [], { withoutTraining = false }: { withoutTraining?: boolean } = {}) {
  const templatesQ = useScheduleBlocks()
  const allTemplates = templatesQ.data
  // Personal → Month leaves training repeats to its Training line while that kind is shown.
  const templates = useMemo(
    () => (allTemplates ?? []).filter(t => t.start_time != null && (!withoutTraining || t.category !== 'training')),
    [allTemplates, withoutTraining],
  )
  const timedPlans = useMemo(() => new Map(templates.flatMap(t => (t.start_time ? [[t.id, t.start_time] as const] : []))), [templates])
  const today = useTodayStr()
  const todayList = useDayTasks(today)
  const asTasks = useMemo(
    () => repeatDayKeys([...tasks, ...todayList.repeatDays, ...todayList.open, ...todayList.done, ...todayList.cancelled]),
    [tasks, todayList.repeatDays, todayList.open, todayList.done, todayList.cancelled],
  )
  return useMemo(() => ({
    /** Repeat days still to do on `day` (none before today), a day that is a task not again. */
    toDoOn: (day: string) => repeatsToDoOn(templates, day, today, asTasks),
    /** Repeat days that passed with no task of their own (no tick, no split): missed on their day (156). */
    missedOn: (day: string) => (day < today ? repeatDaysOn(templates, day, asTasks) : 0),
    /** The titles behind toDoOn and missedOn (the same split: from today on to do, before today missed). */
    titlesOn: (day: string) => {
      const titles = repeatDayTitlesOn(templates, day, asTasks)
      return day < today ? { toDo: [], missed: titles } : { toDo: titles, missed: [] }
    },
    timedPlans,
    ready: !!allTemplates && todayList.ready,
    isError: templatesQ.isError || todayList.isError,
  }), [templates, timedPlans, today, asTasks, allTemplates, todayList.ready, todayList.isError, templatesQ.isError])
}

/** One recurring template by id — a projection of the templates list (one request for every consumer). */
export function useScheduleBlock(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.schedule.templates(),
    queryFn:  fetchScheduleBlocks,
    staleTime: STALE.long,
    enabled: !!id,
    select: blocks => blocks.find(b => b.id === id) ?? null,
  })
}

/** One one-off block by id (entity popups re-read it, never trust a list row). */
export function useTimeBlock(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.schedule.block(id ?? ''),
    queryFn:  () => fetchTimeBlock(id as string),
    enabled: !!id,
    staleTime: 0,
  })
}

/**
 * A task's linked one-off block (null = none). staleTime 0: the plan editor
 * decides "update the existing block" vs "insert one" off this value, so it
 * must reflect the server when the editor opens. Shared options so the
 * editor's one-shot `queryClient.fetchQuery` and the hook use one definition.
 */
export const linkedTimeBlockQuery = (taskId: string) => queryOptions({
  queryKey: qk.schedule.byTask(taskId),
  queryFn:  () => fetchTimeBlockByTaskId(taskId),
  staleTime: 0,
})

/** Deletes a repeating plan with Undo; the days it became (migration 142) get
 *  their link back on Undo. Its Apple Calendar series goes through the queue
 *  (sent right after); Undo makes a new one. Its days nobody acted on yet (an open day's task, 156) go with it and come
 *  back with Undo (their Google Tasks are made again). */
export function useDeleteScheduleBlock() {
  return useRowsDelete({
    table: 'schedule_blocks',
    action: 'delete_schedule_block',
    invalidates: ['taskGraph'],
    cache: qk.schedule.all,
    afterDelete: () => drainICloudSoon(),
    overrides: () => ({ ...SERIES_EVENT_RESET, ...TASK_GOOGLE_RESET }),
    afterRestore: () => drainICloudSoon(),
  })
}

export const timeBlocksQuery = (dateStr: string) => queryOptions({
  queryKey: qk.schedule.day(dateStr),
  queryFn:  () => fetchTimeBlocks(dateStr),
  staleTime: STALE.default,
})

export function useTimeBlocks(dateStr: string) {
  return useQuery(timeBlocksQuery(dateStr))
}

/** iPhone events over several days that started before `dateStr` and cover it (220, D9): the day plan's extra rows. */
export const spanBlocksQuery = (dateStr: string) => queryOptions({
  queryKey: qk.schedule.spans(dateStr),
  queryFn: () => fetchSpanBlocks(dateStr),
  staleTime: STALE.default,
})

export function useSpanBlocks(dateStr: string) {
  return useQuery(spanBlocksQuery(dateStr))
}

/**
 * Each open span's last day by its task (220, D9): an iPhone event over several days is never overdue while it lasts
 * (taskRules.isOverdueOn's `lastDay`). One small read shared by every row; empty before it answers (and before 220).
 */
export function useSpanLastDays() {
  const today = useTodayStr()
  const q = useQuery({ queryKey: qk.schedule.openSpans(today), queryFn: () => fetchOpenSpans(today), staleTime: STALE.default })
  const byTask = useMemo(() => {
    const m = new Map<string, string>()
    for (const b of q.data ?? []) if (b.task_id && b.end_date) m.set(b.task_id, spanLastDay({ ...b, end_date: b.end_date }))
    return m
  }, [q.data])
  return useCallback((taskId: string | null | undefined) => (taskId ? byTask.get(taskId) ?? null : null), [byTask])
}

export const trainingBlocksQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.schedule.trainingRange(from, to),
  queryFn:  () => fetchTrainingBlocksRange(from, to),
  staleTime: STALE.default,
})

export function useTrainingBlocks(from: string, to: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...trainingBlocksQuery(from, to), enabled })
}

/** Every slot in a range with its start and its task (the month's Tasks and Plans lines, the week strip): one read
 *  for the range, never one per day. Shared options: the month prefetches its neighbours with them. */
export const timeBlocksRangeQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.schedule.range(from, to),
  queryFn:  () => fetchTimeBlocksRange(from, to),
  staleTime: STALE.default,
})

export function useTimeBlocksRange(from: string, to: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...timeBlocksRangeQuery(from, to), enabled })
}

export const trainingDayTasksQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.schedule.trainingDays(from, to),
  queryFn:  () => fetchTrainingDayTasks(from, to),
  staleTime: STALE.default,
})

export function useTrainingDayTasks(from: string, to: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...trainingDayTasksQuery(from, to), enabled })
}

// Every one-off block write refreshes the whole task graph: consumers read
// schedule under different sub-keys (day, training range, by-task, block), and
// 'tasks' because a block's title is mirrored FROM its linked task (migration
// 077 retired the old bidirectional date/time sync and the delete-cascade-to-
// task behaviour; the only cross-table effects left are the one-way task-title
// trigger and task_id's ON DELETE CASCADE).
//
/** A slot with no task, 30 minutes later or to the next day: "Gym moved to 18:00 · Undo". `back`: what Undo puts back
 *  (the start or the day it had); null: no Undo (an iPhone event). */
export function useMoveSlot() {
  const undo = useMutationWithFeedback({
    action:         'move_time_block_undo',
    mutationFn:     ({ id, back }: { id: string; title: string; back: UpdateTimeBlockInput }) => updateTimeBlock(id, back),
    successMessage: (_r, { title }) => `${title} is back`,
    invalidates:    ['taskGraph'],
  })
  return useMutationWithFeedback({
    action:      'move_time_block',
    mutationFn:  ({ id, patch }: { id: string; title: string; patch: { start_time: string } | { date: string }; back: UpdateTimeBlockInput | null }) => updateTimeBlock(id, patch),
    silent:      'its own toast, with Undo where it can be put back',
    onSuccess:   (_r, { id, title, patch, back }) => {
      const said = `${title} moved to ${'date' in patch ? formatDate(patch.date) : patch.start_time.slice(0, 5)}`
      if (back) toast.undo(said, () => undo.mutate({ id, title, back }))
      else toast.success(said)
    },
    invalidates: ['taskGraph'],
  })
}

/**
 * Deletes a one-off slot with Undo (the task it belongs to stays). Its Apple
 * Calendar event goes through the queue (sent right after); Undo makes a new one.
 */
export function useDeleteTimeBlock() {
  return useRowsDelete({
    table: 'time_blocks',
    action: 'delete_time_block',
    invalidates: ['taskGraph'],
    cache: qk.schedule.all,
    afterDelete: () => drainICloudSoon(),
    overrides: () => BLOCK_EVENT_RESET,
    afterRestore: () => drainICloudSoon(),
  })
}
