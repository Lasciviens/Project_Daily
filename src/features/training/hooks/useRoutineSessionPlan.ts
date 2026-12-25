import { useMemo } from 'react'
import { useProgressDataContext } from '../progress/progressDataContext'
import { buildCanonicalSessions, type CanonicalExerciseSession, type ExerciseProgressResult, type ProgressMetricKind } from '../progress-engine'
import { resultInRoutine, sessionsInRoutine } from '../exercisePlans'
import { metricKindForExerciseType } from '../progressAggregate'
import { buildSessionPlan, type PlanRow } from '../plan/sessionPlan'
import { buildTrainingAlerts, splitTodayAlerts, type TrainingAlert } from '../plan/nextSession'
import { useTrainingHistory } from './useTrainingProgress'
import type { ProgressData } from './useProgressData'
import type { TrainingHistory } from '../api/hevyApi'
import type { HevyRoutine } from '../types.hevy'

/** A routine lined up with the progress engine: per exercise the program's
 *  prescription, the engine's set-by-set target and last session. An exercise
 *  outside the engine's scope (a routine that isn't in the current program)
 *  still shows its last session. The ONE place Next and the session popup
 *  build their exercise rows. */
export function routinePlanRows(routine: HevyRoutine, progress: ProgressData, history: TrainingHistory): PlanRow[] {
  const metricKindById = new Map<string, ProgressMetricKind>(history.templates.map(t => [t.id, metricKindForExerciseType(t.type)]))
  const decisionById = new Map<string, ExerciseProgressResult>()
  const sessionsById = new Map<string, readonly CanonicalExerciseSession[]>()
  for (const { exercise_template_id: id } of routine.exercises ?? []) {
    // This routine's own plan for the exercise, when another one plans it differently (exercisePlans.ts).
    const decision = resultInRoutine(progress, id, routine.id)
    if (decision) decisionById.set(id, decision)
    sessionsById.set(id, sessionsInRoutine(progress, id, routine.id, progress.sessionsByTemplateId.get(id) ?? buildCanonicalSessions(history.sets, id)))
  }
  return buildSessionPlan(routine.exercises ?? [], { decisionById, sessionsById, metricKindById })
}

/** The engine's alerts (flat, dropping, lighter) for a routine's rows: an exercise's own by its id, the rest as `program`.
 *  Today and the session popup read them here. */
export function routineAlerts(progress: ProgressData, rows: readonly PlanRow[], routineId: string | null): ReturnType<typeof splitTodayAlerts> {
  const all = buildTrainingAlerts(progress.decisions, id => progress.titleById.get(id) ?? 'Exercise', progress.program
    ? { workload: progress.program.workload, corroboratingSignal: progress.program.corroboratingSignal, affectedCount: progress.program.affectedExerciseIds.length } : null)
  return splitTodayAlerts(all, rows.map(r => r.templateId), routineId)
}

/** `routinePlanRows` for the progress data in context (TrainingProgressProvider).
 *  While the engine or the history is still loading, rows carry the routine's
 *  own plan and `targetsLoading` is true. */
export function useRoutineSessionPlan(routine: HevyRoutine | null): { rows: PlanRow[]; targetsLoading: boolean; alertOf: ReadonlyMap<string, TrainingAlert> } {
  const progress = useProgressDataContext()
  const { data: history, isLoading: loadingHistory } = useTrainingHistory()
  const targetsLoading = progress.isLoading || loadingHistory
  const rows = useMemo<PlanRow[]>(() => {
    if (!routine) return []
    if (targetsLoading || !history) {
      return buildSessionPlan(routine.exercises ?? [], { decisionById: new Map(), sessionsById: new Map(), metricKindById: new Map() })
    }
    return routinePlanRows(routine, progress, history)
  }, [routine, progress, history, targetsLoading])
  const alertOf = useMemo(() => routineAlerts(progress, rows, routine?.id ?? null).byExercise, [progress, rows, routine?.id])
  return { rows, targetsLoading, alertOf }
}
