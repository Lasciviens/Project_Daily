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
/** Why an exercise with a target is not sent: another number of sets, gone from the routine, in it twice, changed since. */
export type NotSent = { exercise_template_id: string; why: 'sets' | 'gone' | 'twice' | 'changed' }
export interface HevyTargets {
  /** What the server is sent; empty when no exercise has a weight to send. */
  exercises: TargetExercise[]
  /** How many of them differ from what this app last read of the routine. */
  differs: number
  /** Exercises with a target that is not sent, and why. */
  notSent: NotSent[]
}

export const isWorking = (s: { type: string }) => s.type === 'normal' || s.type === 'failure'

/** The weight of each planned set. One target a set; where the plan has grown by a set or more since (the review's "one more
 *  set") and every target is the same weight, the new ones get it too. Null: which set gets which would be a guess. */
export function weightsFor(targets: readonly { weightKg: number | null }[], planned: number): (number | null)[] | null {
  const kg = targets.map(t => t.weightKg)
  if (kg.length === planned) return kg
  if (kg.length === 0 || kg.length > planned || kg[0] == null || kg.some(w => w !== kg[0])) return null
  return Array.from({ length: planned }, () => kg[0])
}

/** `rows` are the routine's own (buildSessionPlan: its exercises in their order). An exercise whose targets don't fit the
 *  number of sets the routine plans (`weightsFor`) is left out, and so is one that is in the routine twice (a heavy entry and a
 *  back-off): the engine has one target for it in a routine, and which sets it is for would be a guess. */
export function hevyTargets(routine: RoutineForTargets, rows: readonly PlanRow[]): HevyTargets {
  const out: HevyTargets = { exercises: [], differs: 0, notSent: [] }
  const inOrder = [...routine.exercises ?? []].sort((a, b) => a.index - b.index)
  const ids = inOrder.map(ex => ex.exercise_template_id)
  inOrder.forEach((ex, i) => {
    const id = ex.exercise_template_id, row = rows[i]
    const targets = row?.templateId === id ? row.decision?.nextTargets?.nextSession.setTargets : null
    if (!targets || !targets.some(t => t.weightKg != null)) return
    const planned = [...ex.sets ?? []].sort((a, b) => a.index - b.index).filter(isWorking)
    const twice = ids.indexOf(id) !== ids.lastIndexOf(id), weights = twice ? null : weightsFor(targets, planned.length)
    if (!weights) { if (!out.notSent.some(n => n.exercise_template_id === id)) out.notSent.push({ exercise_template_id: id, why: twice ? 'twice' : 'sets' }); return }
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
  twice: 'is in this routine twice', changed: 'was changed in Hevy since',
}

/** What the tap did, in words. `titleOf`: an exercise's name by its id. `left`: what was not touched, and why. */
export function sentWords(sent: SentTargets, titleOf: (id: string) => string, undo = false): { done: string; left: string | null } {
  const n = sent.changed.length
  const done = undo
    ? n === 0 ? 'Nothing was put back' : 'The old weights are back in Hevy'
    : n === 0 ? 'Hevy has these weights already' : n === 1 ? `${titleOf(sent.changed[0].exercise_template_id)}: new weight in Hevy` : `${n} exercises: new weights in Hevy`
  if (sent.skipped.length === 0) return { done, left: null }
  return { done, left: `${undo ? 'Not put back' : 'Not sent'}: ${sent.skipped.map(s => `${titleOf(s.exercise_template_id)} ${WHY[s.why]}`).join('; ')}.` }
}
