// The next session's weights, as they go into the routine in Hevy (owner, 25.12.2026: "Go for 1 and 3" — the app worked
// the next weights out, and they never reached Hevy, where the owner logs). Pure; verify-hevy-targets.
//
// Weights only. The reps are the plan: the progress engine reads the rep range (or the fixed reps) from this same
// routine, so a day's reps written into it would move the plan itself.

import type { PlanRow } from './sessionPlan'

interface RoutineSet { type: string; weight_kg: number | null; index: number }
interface RoutineForTargets { id: string; exercises?: readonly { exercise_template_id: string; index: number; sets?: readonly RoutineSet[] }[] }

/** `expect` (Undo only): touch it only while Hevy still has these weights. */
export interface TargetExercise { exercise_template_id: string; weights: (number | null)[]; expect?: (number | null)[] }
/** Why an exercise with a target is not sent: another number of sets, gone from the routine, in it twice, changed since, or
 *  planned with other sets or reps in another routine (`in`). */
export type NotSent = { exercise_template_id: string; why: 'sets' | 'gone' | 'twice' | 'changed' | 'plan'; in?: string }
export interface HevyTargets {
  /** What the server is sent; empty when no exercise has a weight to send. */
  exercises: TargetExercise[]
  /** How many of them differ from what this app last read of the routine. */
  differs: number
  /** Exercises with a target that is not sent, and why. */
  notSent: NotSent[]
}

const isWorking = (s: RoutineSet) => s.type === 'normal' || s.type === 'failure'

/** `rows` are the routine's own (buildSessionPlan: its exercises in their order). An exercise whose target has another
 *  number of sets than the routine plans is left out, and so is one that is in the routine twice (a heavy entry and a
 *  back-off) or in another current routine with other sets or reps (heavy there, light here): the engine has one target for
 *  it, and which sets it is for would be a guess. */
export function hevyTargets(routine: RoutineForTargets, rows: readonly PlanRow[]): HevyTargets {
  const out: HevyTargets = { exercises: [], differs: 0, notSent: [] }
  const inOrder = [...routine.exercises ?? []].sort((a, b) => a.index - b.index)
  const ids = inOrder.map(ex => ex.exercise_template_id)
  inOrder.forEach((ex, i) => {
    const id = ex.exercise_template_id, row = rows[i]
    const targets = row?.templateId === id ? row.decision?.nextTargets?.nextSession.setTargets : null
    if (!targets || !targets.some(t => t.weightKg != null)) return
    const planned = [...ex.sets ?? []].sort((a, b) => a.index - b.index).filter(isWorking)
    const why = ids.indexOf(id) !== ids.lastIndexOf(id) ? 'twice' as const : row.otherPlan ? 'plan' as const : targets.length !== planned.length ? 'sets' as const : null
    if (why) {
      if (!out.notSent.some(n => n.exercise_template_id === id)) out.notSent.push({ exercise_template_id: id, why, ...(why === 'plan' ? { in: row.otherPlan as string } : {}) })
      return
    }
    const weights = targets.map(t => t.weightKg)
    out.exercises.push({ exercise_template_id: id, weights })
    if (weights.some((kg, n) => kg != null && kg !== planned[n].weight_kg)) out.differs++
  })
  return out
}

export interface SentTargets {
  changed: { exercise_template_id: string; before: (number | null)[]; after: (number | null)[] }[]
  skipped: NotSent[]
  same: number
}

/** Undo: the weights that were there, and only where Hevy still has the ones that were sent. */
export const undoOf = (sent: SentTargets): TargetExercise[] =>
  sent.changed.map(c => ({ exercise_template_id: c.exercise_template_id, weights: c.before, expect: c.after }))

const WHY: Record<NotSent['why'], string> = {
  sets: 'has another number of sets in Hevy', gone: 'is no longer in this routine in Hevy',
  twice: 'is in this routine twice', changed: 'was changed in Hevy since', plan: 'is planned differently in',
}

/** What the tap did, in words. `titleOf`: an exercise's name by its id. `left`: what was not touched, and why. */
export function sentWords(sent: SentTargets, titleOf: (id: string) => string, undo = false): { done: string; left: string | null } {
  const n = sent.changed.length
  const done = undo
    ? n === 0 ? 'Nothing was put back' : 'The old weights are back in Hevy'
    : n === 0 ? 'Hevy has these weights already' : n === 1 ? `${titleOf(sent.changed[0].exercise_template_id)}: new weight in Hevy` : `${n} exercises: new weights in Hevy`
  if (sent.skipped.length === 0) return { done, left: null }
  return { done, left: `${undo ? 'Not put back' : 'Not sent'}: ${sent.skipped.map(s => `${titleOf(s.exercise_template_id)} ${WHY[s.why]}${s.in ? ` ${s.in}` : ''}`).join('; ')}.` }
}
