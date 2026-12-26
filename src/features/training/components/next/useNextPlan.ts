import { useMemo } from 'react'
import { useTrainingBlocks } from '../../../daily/hooks/useSchedule'
import { useTodayStr, nextSessionRange } from '../../hooks/useTrainingSessions'
import { useNextTrainingSession } from '../../hooks/useNextTrainingSession'
import { useHevyRoutines } from '../../hooks/useHevyRoutines'
import { useCurrentProgramRoutines } from '../../hooks/useAthleteProfile'
import { useTrainingHistory } from '../../hooks/useTrainingProgress'
import { useProgressDataContext } from '../../progress/progressDataContext'
import { lastTrainedByRoutine } from '../../progress-engine'
import { resolveNextRoutine, buildTrainingAlerts, splitTodayAlerts, type NextRoutinePick, type PlannedRef, type TrainingAlert } from '../../plan/nextSession'
import type { PlanRow } from '../../plan/sessionPlan'
import { groupRows, usualMinutes } from '../../plan/sessionRows'
import { routinePlanRows } from '../../hooks/useRoutineSessionPlan'
import type { HevyRoutine } from '../../types.hevy'
import type { NextTrainingSession } from '../../trainingPlanModel'

export interface NextPlan {
  isLoading: boolean
  needsCurrentProgram: boolean
  pick: NextRoutinePick | null
  routine: HevyRoutine | null
  session: NextTrainingSession | null
  rows: PlanRow[]
  /** Program-level alerts (the Heads-up box). */
  alerts: TrainingAlert[]
  /** An exercise of this session's own alert, shown on its card. */
  alertByExercise: ReadonlyMap<string, TrainingAlert>
  today: string
  /** The last day any routine was trained (6 months of history), for the break note (S27–S29). */
  lastTrained: string | null
  /** How long the next routine usually takes, in minutes. */
  minutes: number | null
  /** The routine done today, and how many of its exercises change next time. */
  doneToday: { workoutId: string; title: string; changes: number } | null
}

/** Everything the Today tab renders: which routine is next (the planned
 *  session, else the least recently trained current-program routine), each
 *  exercise's engine target lined up with the routine, and the alerts (an
 *  exercise's own on its card, the program's in Heads-up). The
 *  engine result comes from the page's ONE progress-data run (context). */
export function useNextPlan(): NextPlan {
  const progress = useProgressDataContext()
  const today = useTodayStr()
  const { data: session, isLoading: loadingSession } = useNextTrainingSession()
  // Same range/key as useNextTrainingSession — no extra request; needed for
  // the block's source (the routine it was planned from).
  const range = nextSessionRange(today)
  const { data: blocks } = useTrainingBlocks(range.from, range.to)
  const { data: routines, isLoading: loadingRoutines } = useHevyRoutines()
  const { data: program, isLoading: loadingProgram } = useCurrentProgramRoutines()
  const { data: history, isLoading: loadingHistory } = useTrainingHistory()

  const isLoading = progress.isLoading || loadingSession || loadingRoutines || loadingProgram || loadingHistory

  return useMemo<NextPlan>(() => {
    const empty: NextPlan = { isLoading, needsCurrentProgram: progress.needsCurrentProgram, pick: null, routine: null, session: session ?? null, rows: [], alerts: [], alertByExercise: new Map(), today, lastTrained: null, minutes: null, doneToday: null }
    if (isLoading || !routines || !history) return empty

    const block = session?.kind === 'block' ? blocks?.find(b => b.id === session.id) : undefined
    const planned: PlannedRef | null = session
      ? { title: session.title, date: session.date, startTime: session.startTime,
          sourceId: session.routineId ?? (block?.source_type === 'training_session' ? block.source_id ?? null : null) }
      : null
    const lastTrained = lastTrainedByRoutine(history.sets)
    const pick = resolveNextRoutine({
      planned, routines, programRoutineIds: (program ?? []).map(p => p.routine_id), lastTrained,
    })
    const lastAny = [...lastTrained.values()].filter(d => d <= today).sort().pop() ?? null
    const routine = pick?.routineId ? routines.find(r => r.id === pick.routineId) ?? null : null

    const rows = routine ? routinePlanRows(routine, progress, history) : []
    const all = buildTrainingAlerts(
      progress.decisions,
      id => progress.titleById.get(id) ?? 'Exercise',
      progress.program ? { workload: progress.program.workload, corroboratingSignal: progress.program.corroboratingSignal, affectedCount: progress.program.affectedExerciseIds.length } : null,
    )
    const { byExercise, program: alerts } = splitTodayAlerts(all, rows.map(r => r.templateId))
    // Today's newest workout of a current-program routine; only what was done in it can change by it.
    const programIds = new Set((program ?? []).map(p => p.routine_id))
    const setsToday = history.sets.filter(s => s.date === today && s.routine_id && programIds.has(s.routine_id))
    const newest = (history.workouts ?? []).filter(w => setsToday.some(s => s.workout_id === w.id))
      .sort((a, b) => (b.start_time ?? '').localeCompare(a.start_time ?? ''))[0]
    const doneRoutine = newest ? routines.find(r => r.id === newest.routine_id) : undefined
    const doneIds = new Set(setsToday.filter(s => s.workout_id === newest?.id).map(s => s.exercise_template_id))
    const doneToday = newest && doneRoutine
      ? { workoutId: newest.id, title: doneRoutine.title, changes: groupRows(routinePlanRows(doneRoutine, progress, history)).changes.filter(r => doneIds.has(r.templateId)).length }
      : null
    return {
      ...empty, pick, routine, rows, alerts, alertByExercise: byExercise, lastTrained: lastAny, doneToday,
      minutes: routine ? usualMinutes(history.workouts ?? [], routine.id) : null,
    }
  }, [isLoading, progress, session, blocks, routines, program, history, today])
}
