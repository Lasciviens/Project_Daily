// The next session's weights, as they go into the routine in Hevy (owner, 25.12.2026: "Go for 1 and 3" — the app worked
// the next weights out, and they never reached Hevy, where the owner logs). Pure; verify-hevy-targets.
//
// Weights only. The reps are the plan: the progress engine reads the rep range (or the fixed reps) from this same
// routine, so a day's reps written into it would move the plan itself.

import type { PlanRow } from './sessionPlan'

interface RoutineSet { type: string; weight_kg: number | null; index: number }
interface RoutineForTargets { id: string; exercises?: readonly { exercise_template_id: string; index: number; sets?: readonly RoutineSet[] }[] }

export interface TargetExercise { exercise_template_id: string; weights: (number | null)[] }
export interface HevyTargets {
  /** What the server is sent; empty when no exercise has a weight to send. */
  exercises: TargetExercise[]
  /** How many of them differ from what this app last read of the routine. */
  differs: number
}

const isWorking = (s: RoutineSet) => s.type === 'normal' || s.type === 'failure'

/** `rows` are the routine's own (buildSessionPlan: its exercises in their order). An exercise whose target has another
 *  number of sets than the routine plans is left out: which set gets which weight would be a guess. */
export function hevyTargets(routine: RoutineForTargets, rows: readonly PlanRow[]): HevyTargets {
  const out: HevyTargets = { exercises: [], differs: 0 }
  const inOrder = [...routine.exercises ?? []].sort((a, b) => a.index - b.index)
  inOrder.forEach((ex, i) => {
    const row = rows[i]
    const targets = row?.templateId === ex.exercise_template_id ? row.decision?.nextTargets?.nextSession.setTargets : null
    const planned = [...ex.sets ?? []].sort((a, b) => a.index - b.index).filter(isWorking)
    if (!targets || targets.length !== planned.length || !targets.some(t => t.weightKg != null)) return
    const weights = targets.map(t => t.weightKg)
    out.exercises.push({ exercise_template_id: ex.exercise_template_id, weights })
    if (weights.some((kg, n) => kg != null && kg !== planned[n].weight_kg)) out.differs++
  })
  return out
}

export interface SentTargets {
  changed: { exercise_template_id: string; before: (number | null)[] }[]
  skipped: { exercise_template_id: string; why: 'sets' | 'gone' }[]
  same: number
}

/** What the tap did, in words. `titleOf`: an exercise's name by its id. */
export function sentWords(sent: SentTargets, titleOf: (id: string) => string): { done: string; left: string | null } {
  const n = sent.changed.length
  const done = n === 0 ? 'Hevy has these weights already' : n === 1 ? `${titleOf(sent.changed[0].exercise_template_id)}: new weight in Hevy` : `${n} exercises: new weights in Hevy`
  if (sent.skipped.length === 0) return { done, left: null }
  const names = sent.skipped.map(s => titleOf(s.exercise_template_id)).join(', ')
  return { done, left: `Not sent: ${names}. The routine is different in Hevy now — press Sync, then try again.` }
}
