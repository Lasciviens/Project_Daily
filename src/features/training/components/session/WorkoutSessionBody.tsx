import { useMemo, type ReactNode } from 'react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { KeepRoom, Skeleton } from '../../../../shared/ui'
import { summarizeWorkout } from '../../workoutSessionStats'
import { stayingWords } from '../../plan/afterWorkout'
import { changeReason, changeTarget } from '../../plan/sessionRows'
import { useAfterWorkout, type AfterWorkoutView } from '../../hooks/useAfterWorkout'
import { TrainingProgressProvider } from '../next/TrainingProgressProvider'
import { SendToHevy } from './SendToHevy'
import { useSessionAppleWorkout } from '../../hooks/useSessionAppleWorkout'
import type { HevyWorkout } from '../../types.hevy'
import { SessionStatsRow } from './SessionStatsRow'
import { SessionExerciseRows } from './SessionExerciseRows'
import { SessionHealthSection } from './SessionHealthSection'

/** What the workout means for the next time: the weights that move, why, and one tap to have them in Hevy. */
function NextTime({ view }: { view: AfterWorkoutView }) {
  const { changes, staying, done } = view
  const words = stayingWords(changes.length, staying, done)
  if (changes.length === 0 && !words) return null
  return (
    <section className="flex flex-col gap-2 rounded-card border border-accent-200 bg-accent-50 p-3">
      <p className="section-label">Next time</p>
      {changes.map(r => (
        <div key={r.templateId}>
          <p className="text-body font-semibold text-fg">{r.title} · <span className="tabular-nums">{changeTarget(r)}</span></p>
          <p className="text-meta text-fg-2">{changeReason(r)}</p>
        </div>
      ))}
      {words && <p className="text-meta text-fg-2">{words}</p>}
      {changes.length > 0 && <div className="flex empty:hidden"><SendToHevy routine={view.routine} rows={view.rows} /></div>}
    </section>
  )
}

/** The newest workout of a current-program routine is shown against its plan; every other one as it was logged. */
function WithPlan({ workout, children }: { workout: HevyWorkout; children: (view: AfterWorkoutView | null) => ReactNode }) {
  const { view, isLoading } = useAfterWorkout(workout)
  return (
    <>
      <KeepRoom ids="training:after" loading={isLoading} remember={!!view} first="none" skeleton={<Skeleton rounded="rounded-card" className="h-24 w-full" />}>
        {view && <NextTime view={view} />}
      </KeepRoom>
      {children(view)}
    </>
  )
}

function Exercises({ workout, stats, view }: { workout: HevyWorkout; stats: ReturnType<typeof summarizeWorkout>; view: AfterWorkoutView | null }) {
  const exercises = workout.exercises ?? []
  if (exercises.length === 0) return <p className="text-body text-fg-muted">No exercises were logged.</p>
  return (
    <section>
      <p className="section-label mb-1">{view ? 'What you did, against the plan' : `Exercises · ${exercises.length}`}</p>
      <ErrorBoundary label="Exercises" action="training_session_exercises">
        <SessionExerciseRows exercises={exercises} topSets={stats.topSets} against={view?.byExercise} />
      </ErrorBoundary>
      {view && view.leftOut.length > 0 && <p className="border-t border-line pt-2 text-meta text-fg-muted">In the routine, not logged: {view.leftOut.join(', ')}</p>}
    </section>
  )
}

/** A session with a start and an end: the Apple Watch match feeds the stats
 *  row's heart rate and the collapsed "Heart rate & energy" section. */
function TimedBody({ workout, start, end, view }: { workout: HevyWorkout; start: string; end: string; view: AfterWorkoutView | null }) {
  const stats = useMemo(() => summarizeWorkout(workout.exercises ?? []), [workout.exercises])
  const apple = useSessionAppleWorkout(workout.id, start, end)
  return (
    <>
      <SessionStatsRow startTime={start} endTime={end} stats={stats} avgHeartRate={apple.match?.avg_heart_rate ?? null} heartRateLoading={apple.isLoading} />
      <Exercises workout={workout} stats={stats} view={view} />
      <ErrorBoundary label="Apple Watch" action="training_session_watch">
        <SessionHealthSection match={apple.match} isLoading={apple.isLoading} isError={apple.isError} />
      </ErrorBoundary>
    </>
  )
}

function UntimedBody({ workout, view }: { workout: HevyWorkout; view: AfterWorkoutView | null }) {
  const stats = useMemo(() => summarizeWorkout(workout.exercises ?? []), [workout.exercises])
  return (
    <>
      <SessionStatsRow startTime={null} endTime={null} stats={stats} avgHeartRate={null} heartRateLoading={false} />
      <Exercises workout={workout} stats={stats} view={view} />
    </>
  )
}

/** What a logged workout means for the next time (the newest full one of its routine), what it added up to, its exercises
 *  (collapsed) and the Apple Watch numbers (collapsed). */
export function WorkoutSessionBody({ workout }: { workout: HevyWorkout }) {
  const body = (view: AfterWorkoutView | null) => (workout.start_time && workout.end_time
    ? <TimedBody workout={workout} start={workout.start_time} end={workout.end_time} view={view} />
    : <UntimedBody workout={workout} view={view} />)
  // A short version (249) is not held against the full plan and moves no weight: it says so, once.
  if (workout.is_short) return <><p className="text-meta text-fg-2">Short version: it counts as done, your next weights stay.</p>{body(null)}</>
  // A workout made from no routine has no plan to stand against: the engine is not run for it.
  if (!workout.routine_id) return body(null)
  return (
    <ErrorBoundary label="Workout" action="training_session_after">
      <TrainingProgressProvider><WithPlan workout={workout}>{body}</WithPlan></TrainingProgressProvider>
    </ErrorBoundary>
  )
}
