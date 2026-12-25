import { useEffect, useMemo, useRef } from 'react'
import { useProgressDataContext } from '../progress/progressDataContext'
import { buildCanonicalSessions } from '../progress-engine'
import { computeProgressModel } from '../progressModel'
import { sessionsInRoutine } from '../exercisePlans'
import { afterWorkout, isNewestOf, type AfterWorkout } from '../plan/afterWorkout'
import type { PlanRow } from '../plan/sessionPlan'
import type { HevyRoutine, HevyWorkout } from '../types.hevy'
import { useCurrentProgramRoutines, useExerciseTargetOverrides } from './useAthleteProfile'
import { useHevyRoutines } from './useHevyRoutines'
import { routinePlanRows } from './useRoutineSessionPlan'
import { useTrainingHistory } from './useTrainingProgress'

export interface AfterWorkoutView extends AfterWorkout {
  routine: HevyRoutine
  /** The routine's rows as they are now — what Send to Hevy sends. */
  rows: PlanRow[]
}

/**
 * A finished workout against its plan, and the next time (plan/afterWorkout.ts): only for the newest workout of a routine
 * in the current program; null for any other. "Planned" is the engine run on the days before it, so nothing is stored.
 */
export function useAfterWorkout(workout: HevyWorkout): { view: AfterWorkoutView | null; isLoading: boolean } {
  const progress = useProgressDataContext()
  const { data: history, isLoading: loadingHistory, isFetching, refetch } = useTrainingHistory()
  const { data: routines } = useHevyRoutines()
  const { data: program } = useCurrentProgramRoutines()
  const { data: overrides } = useExerciseTargetOverrides()
  const inProgram = !!workout.routine_id && !!program?.some(p => p.routine_id === workout.routine_id)
  const known = !!history?.workouts?.some(w => w.id === workout.id)
  const newest = known && isNewestOf(history?.workouts ?? [], workout)

  // The history on this device can be older than the workout (a push opened the app): it is read again, once.
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (!history || known || !inProgram || asked.current === workout.id) return
    asked.current = workout.id
    void refetch()
  }, [history, known, inProgram, workout.id, refetch])

  const view = useMemo<AfterWorkoutView | null>(() => {
    const routine = routines?.find(r => r.id === workout.routine_id)
    if (!history || !newest || !routine || !program || !inProgram || progress.isLoading) return null
    const date = history.sets.find(s => s.workout_id === workout.id)?.date
    if (!date) return null
    const earlier = { ...history, sets: history.sets.filter(s => s.workout_id !== workout.id && s.date <= date) }
    const then = computeProgressModel({
      history: earlier, currentProgram: program, routines: routines ?? [], targetOverrides: overrides ?? [],
      sleepPoints: [], bodyweight: [], targetDays: null, today: date,
    })
    const rows = routinePlanRows(routine, progress, history)
    const sessionsOf = (id: string) => sessionsInRoutine(progress, id, routine.id, progress.sessionsByTemplateId.get(id) ?? buildCanonicalSessions(history.sets, id))
    return { ...afterWorkout(workout.id, routinePlanRows(routine, then, earlier), rows, sessionsOf), routine, rows }
  }, [history, newest, routines, program, overrides, inProgram, progress, workout])

  return { view, isLoading: inProgram && !view && (loadingHistory || (!known && isFetching) || (newest && progress.isLoading)) }
}
