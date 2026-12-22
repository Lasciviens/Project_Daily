import type { QueryClient } from '@tanstack/react-query'
import { scheduleBlocksQuery, trainingBlocksQuery, trainingDayTasksQuery } from '../daily/hooks/useSchedule'
import { hevyWorkoutsRangeQuery } from './hooks/useHevyWorkouts'
import { hevyRoutinesQuery } from './hooks/useHevyRoutines'
import { trainingSkipsQuery } from './hooks/useTrainingSkips'
import { currentProgramRoutinesQuery } from './hooks/useAthleteProfile'
import { nextSessionRange } from './hooks/useTrainingSessions'
import { trainingWeekRange } from './hooks/useTrainingWeek'

// The first reads behind "this week" and "the next session", shared by the pages that open with them (Home's
// brief, Training's Today). Each is the hook's own query options with the hook's own range.

/** useTrainingWeek()'s reads for the week of `today`: the plans, the workouts done, the repeats, and the plan
 *  context (the routines, the skips, the current program). */
export function startTrainingWeekReads(qc: QueryClient, today: string): void {
  const { from, to } = trainingWeekRange(today)
  void qc.prefetchQuery(trainingBlocksQuery(from, to))
  void qc.prefetchQuery(trainingDayTasksQuery(from, to))
  void qc.prefetchQuery(hevyWorkoutsRangeQuery(from, to))
  void qc.prefetchQuery(scheduleBlocksQuery())
  startPlanContextReads(qc, today)
}

/** usePlanContext()'s reads: what gives a planned session its status (the day plan reads them too). */
export function startPlanContextReads(qc: QueryClient, today: string): void {
  void qc.prefetchQuery(trainingSkipsQuery(today))
  void qc.prefetchQuery(hevyRoutinesQuery())
  void qc.prefetchQuery(currentProgramRoutinesQuery())
}

/** useNextTrainingSession()'s own reads on `today` (it also reads the week above). */
export function startNextSessionReads(qc: QueryClient, today: string): void {
  const { from, to } = nextSessionRange(today)
  void qc.prefetchQuery(trainingBlocksQuery(from, to))
  void qc.prefetchQuery(trainingDayTasksQuery(from, to))
}
