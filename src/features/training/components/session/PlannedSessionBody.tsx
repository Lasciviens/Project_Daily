import { useMemo } from 'react'
import { Dumbbell } from 'lucide-react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { SkeletonText } from '../../../../shared/ui'
import { daysBetween } from '../../plan/nextSession'
import { lastTrainedByRoutine } from '../../progress-engine'
import { useRoutineSessionPlan } from '../../hooks/useRoutineSessionPlan'
import { useTrainingHistory } from '../../hooks/useTrainingProgress'
import { TrainingProgressProvider } from '../next/TrainingProgressProvider'
import type { HevyRoutine } from '../../types.hevy'
import { usualMinutes } from '../../plan/sessionRows'
import { PlannedExerciseRows } from './PlannedExerciseRows'
import { SendToHevy } from './SendToHevy'
import { ShortVersion } from './ShortVersion'
import { formatDurationMinutes } from '../../../../shared/utils/formatDuration'

function lastDoneText(last: string | null, today: string): string {
  if (!last) return 'Not trained in the last 6 months'
  const d = daysBetween(last, today)
  return d === 0 ? 'Last done today' : d === 1 ? 'Last done yesterday' : `Last done ${d} days ago`
}

function RoutineExercises({ routine, todayStr }: { routine: HevyRoutine; todayStr: string }) {
  const { rows, targetsLoading, alertOf } = useRoutineSessionPlan(routine)
  const { data: history } = useTrainingHistory()
  const last = useMemo(() => (history ? lastTrainedByRoutine(history.sets).get(routine.id) ?? null : undefined), [history, routine.id])
  const minutes = history ? usualMinutes(history.workouts ?? [], routine.id) : null
  if (rows.length === 0) return <p className="text-body text-fg-muted">This routine has no exercises yet.</p>
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {!targetsLoading && <SendToHevy routine={routine} rows={rows} main={false} />}
        {!targetsLoading && <ShortVersion routine={routine} rows={rows} />}
        {last !== undefined && <span className="text-meta text-fg-muted">{lastDoneText(last, todayStr)}{minutes ? ` · about ${formatDurationMinutes(minutes)}` : ''}</span>}
      </div>
      <PlannedExerciseRows rows={rows} targetsLoading={targetsLoading} alertOf={alertOf} />
    </section>
  )
}

/** A planned session's exercises with the progress engine's targets. The
 *  engine runs once here (its own provider — the popup opens outside the
 *  Training page) and only for a plan linked to a routine. */
export function PlannedSessionBody({ routine, routinesLoading, todayStr }: { routine: HevyRoutine | null; routinesLoading: boolean; todayStr: string }) {
  if (routinesLoading) return <SkeletonText lines={4} />
  if (!routine) {
    return (
      <p className="flex items-start gap-2 text-body text-fg-muted">
        <Dumbbell aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
        This session isn&apos;t linked to a Hevy routine, so there&apos;s no exercise list. Plan it from a routine (Training → Library → Routines) to see targets here.
      </p>
    )
  }
  return (
    <ErrorBoundary label="Planned exercises" action="training_session_plan">
      <TrainingProgressProvider>
        <RoutineExercises routine={routine} todayStr={todayStr} />
      </TrainingProgressProvider>
    </ErrorBoundary>
  )
}
