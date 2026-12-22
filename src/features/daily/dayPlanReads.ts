import type { QueryClient } from '@tanstack/react-query'
import { mondayOfStr, shiftDateStr } from '../../shared/utils/dateUtils'
import { dayTasksQuery, tasksByWeekQuery } from '../todo/hooks/useTodos'
import { importMarksQuery } from '../calendar/imports/useImportMarks'
import { wishesQuery } from '../wishes/hooks/useWishes'
import { startPlanContextReads } from '../training/weekReads'
import { scheduleBlocksQuery, spanBlocksQuery, timeBlocksQuery } from './hooks/useSchedule'

/**
 * The Day plan's first reads for today (DayAgenda — Personal's hero and Home's day card show the same list):
 * the day's tasks, its slots (and the day before's, for one past midnight), the repeats, the iPhone events
 * covering it and their marks, the two bands (open wishes, this week's undated tasks) and the plan context.
 * Each is the hook's own query options. What a row reads once the list is in (its subtasks, a slot's task) stays
 * with the row.
 */
export function startDayPlanReads(qc: QueryClient, today: string): void {
  const monday = mondayOfStr(today)
  void qc.prefetchQuery(dayTasksQuery(today, today))
  void qc.prefetchQuery(scheduleBlocksQuery())
  void qc.prefetchQuery(timeBlocksQuery(today))
  void qc.prefetchQuery(timeBlocksQuery(shiftDateStr(today, -1)))
  void qc.prefetchQuery(spanBlocksQuery(today))
  void qc.prefetchQuery(importMarksQuery())
  void qc.prefetchQuery(wishesQuery())
  void qc.prefetchQuery(tasksByWeekQuery(monday, shiftDateStr(monday, 6)))
  startPlanContextReads(qc, today)
}
