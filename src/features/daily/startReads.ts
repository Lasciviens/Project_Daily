import type { QueryClient } from '@tanstack/react-query'
import { mondayOfStr, shiftDateStr, todayStr } from '../../shared/utils/dateUtils'
import { hevyWorkoutsRangeQuery } from '../training/hooks/useHevyWorkouts'
import { watchesBetweenQuery } from '../media/hooks/useWatchesBetween'
import { RECENT_READING_DAYS, readingEventsQuery } from '../books/hooks/useLibrary'
import { subscriptionsQuery } from '../settings/hooks/useSubscriptions'
import { startDayPlanReads } from './dayPlanReads'
import { dayNutritionQuery } from './hooks/useDayNutrition'
import { timeBlocksRangeQuery } from './hooks/useSchedule'

/**
 * Personal's first reads (app/openedPageReads.ts starts them when the app may read): what a phone's first screen
 * draws on today — the header's day line, the week strip and the Day plan. The quick rail and the glance board
 * below read when they mount, as do the day line's steps (a Health window) and anything that waits for an answer.
 * A link to another day or to the Diary (`?date=`, `?view=`) starts none of these (startReadsRules.readsPageOf).
 */
export function startReads(qc: QueryClient): void {
  const today = todayStr()
  const monday = mondayOfStr(today)
  startDayPlanReads(qc, today)
  // The week strip's slots (its tasks are the Day plan's week read).
  void qc.prefetchQuery(timeBlocksRangeQuery(monday, shiftDateStr(monday, 6)))
  // The header's day line (DayLine): trained, eaten, watched, read, a renewal.
  void qc.prefetchQuery(hevyWorkoutsRangeQuery(today, today))
  void qc.prefetchQuery(dayNutritionQuery(today))
  void qc.prefetchQuery(watchesBetweenQuery(today, today))
  void qc.prefetchQuery(readingEventsQuery(RECENT_READING_DAYS))
  void qc.prefetchQuery(subscriptionsQuery())
}
