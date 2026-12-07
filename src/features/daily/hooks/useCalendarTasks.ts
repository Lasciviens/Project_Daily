import { useCallback, useMemo } from 'react'
import { todayStr } from '../../../shared/utils/dateUtils'
import { calendarTaskCounts, onTasksLine, timedEntriesByDay } from '../monthLines'
import type { Task } from '../../todo/types'
import { useRepeatDays, useTimeBlocksRange } from './useSchedule'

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
  const today = todayStr()
  const timed = useMemo(
    () => timedEntriesByDay((tasks ?? []).filter(t => onTasksLine(t, withoutTraining)), (slots.data ?? []).filter(s => !s.task || onTasksLine(s.task, withoutTraining)), repeats.timedPlans),
    [tasks, slots.data, repeats.timedPlans, withoutTraining],
  )
  const countsOn = useCallback((day: string) => {
    const c = calendarTaskCounts((timed.get(day) ?? []).map(e => e.task), day, today)
    return { ...c, open: c.open + repeats.toDoOn(day), missed: c.missed + repeats.missedOn(day) }
  }, [timed, today, repeats])
  return {
    countsOn,
    timed,
    /** The slots and the repeats have answered (or failed); the caller adds its own task read. */
    answered: (repeats.ready || repeats.isError) && (slots.data !== undefined || slots.isError),
    failed: slots.isError || repeats.isError,
    refetch: slots.refetch,
  }
}
