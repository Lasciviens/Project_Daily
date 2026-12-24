import { dayNutritionQuery } from '../daily/hooks/useDayNutrition'
import { waterDayQuery } from '../daily/hooks/useWater'
import { spanBlocksQuery, timeBlocksQuery, trainingBlocksQuery, trainingDayTasksQuery } from '../daily/hooks/useSchedule'
import { dayTasksQuery, tasksByMonthQuery } from '../todo/hooks/useTodos'
import { hevyWorkoutsRangeQuery } from '../training/hooks/useHevyWorkouts'
import { stravaActivitiesQuery } from '../training/hooks/useStravaActivities'
import { healthMetricSeriesQuery, healthWorkoutSummariesQuery, sleepSeriesQuery } from '../health/hooks/useHealthExport'
import { latestBodyweightQuery } from '../health/hooks/useBodyweight'
import { lastPlayedQuery } from '../games/hooks/useGameLibrary'
import { shopCostsSpentQuery, shopItemsSpentQuery } from '../shop/hooks/useShopMoney'
import { watchesBetweenQuery } from '../media/hooks/useWatchesBetween'
import { mealNamesQuery } from '../recipes/hooks/useMealNames'
import { doseFactsQuery } from '../supplements/hooks/useSupplements'
import { isCheckDay } from './dayChecks'
import { dayCheckRanges, diaryDayRanges } from './diaryRanges'
import type { ReadsClient } from './readAheadRules'
import { diaryChecksQuery } from './hooks/useDiaryChecks'
import { dayStoryQuery } from './hooks/useDayStory'
import { diaryEntryQuery } from './hooks/useDiary'

// The Diary's reads of one day that need nothing but the day (owner, 22.12.2026: "Diary still takes long time to load.
// Dont we have the whole data already? What does it processing so much?"; the owner picked the lead's fix "A + B + C" —
// C, in the lead's words: "the previous day is read ahead so stepping back is instant"). useDiaryReadAhead starts them
// for the day before the shown one once that day has landed and the page is quiet. Each is its hook's own query
// options with the hook's own range (diaryDayRanges, dayCheckRanges): a hook that mounts on that day finds its answer
// — never a key, a query function or a stale time written here (verify-start-reads, verify-diary-speed). What does not
// change with the day (the library, the repeats, the targets, the routines) is in memory already; what waits for
// another answer (the job's day task, the notes' cost) stays with its hook.

/** A day's reads for the Diary's cards and the page header's day line. `today`: the device's day. */
export function startDiaryDayReads(qc: ReadsClient, day: string, today: string): void {
  const r = diaryDayRanges(day, today)
  // What happened: the day's own reads — food and water, tasks and slots, training, Health's Day window, the
  // weight, the game played last, Shop's money, Check your day's answers.
  void qc.prefetchQuery(dayNutritionQuery(day))
  void qc.prefetchQuery(waterDayQuery(day))
  void qc.prefetchQuery(dayTasksQuery(day, today))
  void qc.prefetchQuery(timeBlocksQuery(day))
  void qc.prefetchQuery(spanBlocksQuery(day))
  void qc.prefetchQuery(hevyWorkoutsRangeQuery(day, day))
  void qc.prefetchQuery(stravaActivitiesQuery(r.activities))
  void qc.prefetchQuery(trainingBlocksQuery(day, day))
  void qc.prefetchQuery(trainingDayTasksQuery(day, day))
  void qc.prefetchQuery(sleepSeriesQuery(r.win.fetchFrom, r.win.to))
  void qc.prefetchQuery(healthMetricSeriesQuery('step_count', r.win.fetchFrom, r.win.to))
  void qc.prefetchQuery(healthMetricSeriesQuery('active_energy', r.win.fetchFrom, r.win.to))
  void qc.prefetchQuery(healthMetricSeriesQuery('basal_energy_burned', r.win.fetchFrom, r.win.to))
  void qc.prefetchQuery(healthMetricSeriesQuery('resting_heart_rate', r.win.fetchFrom, r.win.to))
  void qc.prefetchQuery(healthMetricSeriesQuery('heart_rate_variability', r.win.fetchFrom, r.win.to))
  void qc.prefetchQuery(latestBodyweightQuery(day))
  void qc.prefetchQuery(healthWorkoutSummariesQuery(day, day))
  void qc.prefetchQuery(lastPlayedQuery(day))
  void qc.prefetchQuery(shopItemsSpentQuery(day, day))
  void qc.prefetchQuery(shopCostsSpentQuery(day, day))
  void qc.prefetchQuery(diaryChecksQuery(day, day))
  // …and the weeks before it, for "than usual" and the highlights (dayCompare).
  void qc.prefetchQuery(sleepSeriesQuery(r.sleepFrom, r.usualTo))
  void qc.prefetchQuery(healthMetricSeriesQuery('step_count', r.stepsFrom, r.usualTo))
  void qc.prefetchQuery(hevyWorkoutsRangeQuery(r.workoutsFrom, day))
  void qc.prefetchQuery(tasksByMonthQuery(r.workFrom, r.workTo))
  // Your day's words, the meals' names, and the watches of the page header's day line.
  void qc.prefetchQuery(diaryEntryQuery(day))
  void qc.prefetchQuery(mealNamesQuery(day, day))
  void qc.prefetchQuery(watchesBetweenQuery(day, day))
  // The day's notes: only a day that is over has any (DayStoryCard reads no other).
  if (day < today) {
    void qc.prefetchQuery(dayStoryQuery(day))
  }
  // Check your day asks about the last days only (isCheckDay): its sleep baseline, and for a day that is over the
  // days its sessions may have been done on.
  if (isCheckDay(day, today)) {
    const c = dayCheckRanges(day, today)
    void qc.prefetchQuery(sleepSeriesQuery(c.sleepFrom, day))
    if (day < today) {
      void qc.prefetchQuery(hevyWorkoutsRangeQuery(c.workoutsFrom, c.workoutsTo))
    }
  }
}

/** A day's taken doses and dose states. Apart from the rest: useSupplementDoses reads them only for an account that
 *  has schedules, so the caller starts this only then (an account with none never asks). */
export function startDiaryDoseReads(qc: ReadsClient, day: string): void {
  void qc.prefetchQuery(doseFactsQuery(day, day))
}
