// A finished workout against its plan, and what it means for the next time (owner, 25.12.2026: "Go for 1 and 3"). Pure;
// verify-after-workout. It decides nothing: "planned" is the progress engine run on the days before the workout, "next"
// is the engine as it stands now, and this only lines the two up with what was lifted.

import type { CanonicalExerciseSession, SetTarget } from '../progress-engine/types'
import { formatSessionSets } from '../progress-engine/format'
import type { Tone } from '../../../shared/ui/Tone'
import type { PlanRow } from './sessionPlan'
import { isChange, type WorkoutTime } from './sessionRows'

export interface DidRow {
  did: string
  /** What the plan was, when it was something else than what was done. */
  planned: string | null
  pill: { text: string; tone: Tone } | null
}

export interface AfterWorkout {
  byExercise: ReadonlyMap<string, DidRow>
  /** The exercises whose weight moves next time. */
  changes: PlanRow[]
  /** How many of the routine's exercises were done. */
  done: number
  /** How many of the session's other exercises stay as they are (one the engine has no target for is not among them). */
  staying: number
  /** In the routine as it is now, not in the workout. */
  leftOut: string[]
}

const total = (xs: readonly (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0)

function pillOf(session: CanonicalExerciseSession, targets: readonly SetTarget[], before: PlanRow, after: PlanRow | undefined): DidRow['pill'] {
  const sets = session.comparableWorkingSets
  const top = Math.max(...sets.map(s => s.weightKg ?? 0)), aimed = Math.max(...targets.map(t => t.weightKg ?? 0))
  const lighter = before.metricKind === 'assistedWeight' ? top > aimed : top < aimed
  if (after?.decision?.currentAction === 'READY_TO_INCREASE') return { text: 'Top, 2nd time', tone: 'success' }
  if (after?.decision?.currentAction === 'REPEAT_AT_TOP') return { text: 'Top of range', tone: 'success' }
  if (before.decision?.currentAction === 'READY_TO_INCREASE' && !lighter) return { text: 'New weight', tone: 'info' }
  if (sets.length < targets.length) return { text: `${sets.length} of ${targets.length} sets`, tone: 'neutral' }
  if (top !== aimed) return { text: lighter ? 'Lighter' : 'Heavier', tone: 'neutral' }
  // Timed and distance moves are counted in their own unit: only reps are put into words here.
  if (before.metricKind === 'duration' || before.metricKind === 'distance') return null
  const more = total(sets.slice(0, targets.length).map(s => s.reps)) - total(targets.map(t => t.quantity))
  if (more === 0) return { text: 'On track', tone: 'neutral' }
  return { text: `${more > 0 ? '+' : '−'}${Math.abs(more)} ${Math.abs(more) === 1 ? 'rep' : 'reps'}`, tone: more > 0 ? 'success' : 'neutral' }
}

/**
 * `before`: the routine's rows as the engine had them the day before this workout; `after`: as they are now.
 * `sessionsOf`: an exercise's sessions, this workout's among them.
 */
export function afterWorkout(workoutId: string, before: readonly PlanRow[], after: readonly PlanRow[], sessionsOf: (templateId: string) => readonly CanonicalExerciseSession[]): AfterWorkout {
  const byExercise = new Map<string, DidRow>()
  const leftOut: string[] = []
  const changes: PlanRow[] = []
  let staying = 0
  const seen = new Set<string>()
  before.forEach((row, i) => {
    if (seen.has(row.templateId)) return
    seen.add(row.templateId)
    const sessions = sessionsOf(row.templateId)
    const session = sessions.find(s => s.workoutId === workoutId)
    if (!session || session.allSets.length === 0) { leftOut.push(row.title); return }
    const now = after[i]?.templateId === row.templateId ? after[i] : after.find(r => r.templateId === row.templateId)
    // Done again since, in another routine: then "next time" is no longer this workout's.
    const newest = sessions[sessions.length - 1]?.workoutId === workoutId
    if (newest && now) { if (isChange(now)) changes.push(now); else if (now.target) staying++ }
    // In the routine twice: Hevy's two entries read as one session here, so neither can be held against its own plan.
    if (before.filter(r => r.templateId === row.templateId).length > 1) return
    const did = formatSessionSets(session.allSets, row.metricKind)
    const targets = row.decision?.nextTargets?.nextSession.setTargets ?? null
    byExercise.set(row.templateId, {
      did, planned: row.target && row.target !== did ? row.target : null,
      pill: targets && session.comparableWorkingSets.length > 0 ? pillOf(session, targets, row, newest ? now : undefined) : null,
    })
  })
  return { byExercise, changes, staying, leftOut, done: seen.size - leftOut.length }
}

/** Whether this is the routine's newest full workout: only then is there a "next time" to speak of, and only then is the
 *  plan before it worked out with the program as it is now. A short one (249) has no next time, and takes none away. */
export function isNewestOf(workouts: readonly WorkoutTime[], workout: { id: string; routine_id: string | null }): boolean {
  if (!workout.routine_id) return false
  const mine = workouts.filter(w => w.routine_id === workout.routine_id && !w.is_short && w.start_time)
  const newest = mine.reduce<WorkoutTime | null>((a, b) => (!a || (b.start_time as string) > (a.start_time as string) ? b : a), null)
  return newest?.id === workout.id
}

/** The line under the changes: what the others do. `of`: how many exercises were done. */
export function stayingWords(changes: number, staying: number, of: number): string {
  if (changes === 0) return staying === 0 ? '' : staying === of ? 'Same weights next time. One more rep anywhere is progress.' : `${staying} ${staying === 1 ? 'exercise stays' : 'exercises stay'} the same next time.`
  return staying === 0 ? '' : staying === 1 ? 'The other one stays.' : `The other ${staying} stay.`
}
