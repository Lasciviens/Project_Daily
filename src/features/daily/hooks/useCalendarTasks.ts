import { useCallback, useMemo } from 'react'
import { calendarTaskCounts, onTasksLine, spanLastDays, taskStatesOn, timedEntriesByDay, type TaskOnDay } from '../monthLines'
import { useImportView } from '../../calendar/imports/useImportMarks'
import type { Task } from '../../todo/types'
import { useRepeatDays, useTimeBlocksRange } from './useSchedule'
import { useTodayStr } from '../../../shared/hooks/useToday'

/**
 * The tasks a calendar day counts — Personal → Month's Tasks line and the week strip, one rule
 * (monthLines.timedEntriesByDay; owner, 07.12.2026: "Every task without a time" stays off the calendar): the
 * range's tasks with a time that day (their slot, their due time, their repeat's time) plus the repeat days with a
 * time still to do, or missed. `tasks`: the range's one task read; `withoutTraining`: while the month's Training line
 * is shown, training sessions and their repeats are its, not the Tasks line's (each counts once).
 * `from`/`to`: yyyy-MM-dd, both in. `timed`: each day's tasks with their time (the month's Upcoming list).
 */
export function useCalendarTasks(from: string, to: string, tasks: readonly Task[] | undefined, { withoutTraining = false, enabled = true }: { withoutTraining?: boolean; enabled?: boolean } = {}) {
  const slots = useTimeBlocksRange(from, to, { enabled })
  const repeats = useRepeatDays(tasks ?? [], { withoutTraining })
  const today = useTodayStr()
  // D8 and the iPhone filter (D10): an unticked calendar's items, and those the filter leaves out, count nowhere — a
  // view rule over the reads (NEVER_HIDES).
  const hidden = useImportView()
  const timed = useMemo(() => {
    const shown = (taskId: string, ref: { blockId?: string | null; scheduleBlockId?: string | null } = {}) => !hidden({ taskId, ...ref })
    return timedEntriesByDay(
      (tasks ?? []).filter(t => onTasksLine(t, withoutTraining) && shown(t.id, { scheduleBlockId: t.schedule_block_id })),
      (slots.data ?? []).filter(s => !s.task || (onTasksLine(s.task, withoutTraining) && shown(s.task.id, { blockId: s.id }))),
      repeats.timedPlans,
    )
  }, [tasks, slots.data, repeats.timedPlans, withoutTraining, hidden])
  // A span still on (D9) counts as open on each day it covers.
  const lastDays = useMemo(() => spanLastDays(slots.data ?? []), [slots.data])
  const countsOn = useCallback((day: string) => {
    const c = calendarTaskCounts((timed.get(day) ?? []).map(e => e.task), day, today, id => lastDays.get(id) ?? null)
    return { ...c, open: c.open + repeats.toDoOn(day), missed: c.missed + repeats.missedOn(day) }
  }, [timed, today, repeats, lastDays])
  /** The same day's tasks by name with their state (the month's Tasks line names one task — owner, 11.12.2026). */
  const namesOn = useCallback((day: string): TaskOnDay[] => {
    const r = repeats.titlesOn(day)
    return [
      ...taskStatesOn((timed.get(day) ?? []).map(e => e.task), day, today, id => lastDays.get(id) ?? null),
      ...r.toDo.map(title => ({ title, state: 'open' as const })),
      ...r.missed.map(title => ({ title, state: 'missed' as const })),
    ]
  }, [timed, today, repeats, lastDays])
  return {
    countsOn,
    namesOn,
    timed,
    /** The slots and the repeats have answered (or failed); the caller adds its own task read. */
    answered: (repeats.ready || repeats.isError) && (slots.data !== undefined || slots.isError),
    failed: slots.isError || repeats.isError,
    refetch: slots.refetch,
  }
}
