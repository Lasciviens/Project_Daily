import { useCallback, useMemo } from 'react'
import { todayStr } from '../../../shared/utils/dateUtils'
import { calendarTaskCounts, onTasksLine, spanLastDays, timedEntriesByDay } from '../monthLines'
import { hiddenByImport } from '../../items/itemRules'
import { useImportMarks } from '../../calendar/imports/useImportMarks'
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
  // D8: an unticked iPhone calendar's items count nowhere — a view rule over the reads (NEVER_HIDES).
  const { markOf, markOfTask } = useImportMarks({ enabled })
  const timed = useMemo(() => {
    const marks = { markOf, markOfTask }
    const shown = (taskId: string, ref: { blockId?: string | null; scheduleBlockId?: string | null } = {}) => !hiddenByImport(marks, { taskId, ...ref })
    return timedEntriesByDay(
      (tasks ?? []).filter(t => onTasksLine(t, withoutTraining) && shown(t.id, { scheduleBlockId: t.schedule_block_id })),
      (slots.data ?? []).filter(s => !s.task || (onTasksLine(s.task, withoutTraining) && shown(s.task.id, { blockId: s.id }))),
      repeats.timedPlans,
    )
  }, [tasks, slots.data, repeats.timedPlans, withoutTraining, markOf, markOfTask])
  // A span still on (D9) counts as open on each day it covers.
  const lastDays = useMemo(() => spanLastDays(slots.data ?? []), [slots.data])
  const countsOn = useCallback((day: string) => {
    const c = calendarTaskCounts((timed.get(day) ?? []).map(e => e.task), day, today, id => lastDays.get(id) ?? null)
    return { ...c, open: c.open + repeats.toDoOn(day), missed: c.missed + repeats.missedOn(day) }
  }, [timed, today, repeats, lastDays])
  return {
    countsOn,
    timed,
    /** The slots and the repeats have answered (or failed); the caller adds its own task read. */
    answered: (repeats.ready || repeats.isError) && (slots.data !== undefined || slots.isError),
    failed: slots.isError || repeats.isError,
    refetch: slots.refetch,
  }
}
