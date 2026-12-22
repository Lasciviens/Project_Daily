import type { QueryClient } from '@tanstack/react-query'
import { todayStr } from '../../shared/utils/dateUtils'
import { startDayPlanReads } from '../daily/dayPlanReads'
import { dayNutritionQuery } from '../daily/hooks/useDayNutrition'
import { dayTargetsQuery } from '../daily/hooks/useDayTargets'
import { waterDayQuery } from '../daily/hooks/useWater'
import { startNextSessionReads, startTrainingWeekReads } from '../training/weekReads'
import { hevyWorkoutsRangeQuery, recentHevyWorkoutsQuery } from '../training/hooks/useHevyWorkouts'
import { stravaActivitiesQuery } from '../training/hooks/useStravaActivities'
import { athleteProfileQuery } from '../training/hooks/useAthleteProfile'
import { userMoviesQuery } from '../media/hooks/useMovies'
import { userTvQuery } from '../media/hooks/useTVSeries'
import { latestReportQuery } from '../ai/claude/hooks/useReports'
import { weekSoFarReads } from './hooks/useWeekTrainingStats'

/**
 * Home's first reads (app/openedPageReads.ts starts them when the app may read): what its first screen draws at
 * every width — the brief, the weekly report and the day card. The cards a width may leave out or swap for a
 * tile (transit, weather, the glance tiles, news) read when they mount, as do the reads that wait for an answer
 * (the next episode, a row's subtasks) or the phone's position.
 */
export function startReads(qc: QueryClient): void {
  const today = todayStr()
  // The day card, and the brief's tasks and schedule (the same day list and slots).
  startDayPlanReads(qc, today)
  // The brief's training lines: the next session, this week's sessions, and the week so far.
  startNextSessionReads(qc, today)
  startTrainingWeekReads(qc, today)
  const week = weekSoFarReads(today)
  void qc.prefetchQuery(hevyWorkoutsRangeQuery(week.weekStart, today))
  void qc.prefetchQuery(recentHevyWorkoutsQuery())
  void qc.prefetchQuery(stravaActivitiesQuery(week.strava))
  void qc.prefetchQuery(athleteProfileQuery())
  // …its food and water…
  void qc.prefetchQuery(dayNutritionQuery(today))
  void qc.prefetchQuery(dayTargetsQuery())
  void qc.prefetchQuery(waterDayQuery(today))
  // …and what to watch (the library).
  void qc.prefetchQuery(userTvQuery())
  void qc.prefetchQuery(userMoviesQuery())
  void qc.prefetchQuery(latestReportQuery())
}
