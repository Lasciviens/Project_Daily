// One exercise, planned differently in two routines (heavy 3 × 5–8 on Lower A, light 3 × 12–15 on Lower B): each plan is
// its own line of progress, with its own sessions, target and call. Before 26.12.2026 the engine had one result per
// exercise, with the first routine's range and whichever session came last, so the light day's weight could stand on the
// heavy day. An exercise its routines plan alike, and one that is in a single routine, keep their one result. Pure;
// verify-own-targets.

import { routineTargetFromSets } from './progress-engine/policies'
import type { CanonicalExerciseSession, ExercisePlan, ExerciseProgressResult, RoutineTarget } from './progress-engine/types'

interface PlannedSet { type: string; reps: number | null; rep_range_start: number | null; rep_range_end: number | null }
export interface PlanRoutine { id: string; title: string; exercises?: readonly { exercise_template_id: string; sets?: readonly PlannedSet[] }[] }
export interface PlanGroup extends ExercisePlan { target: RoutineTarget }

/** The different plans the routines have for an exercise, in the routines' order; none when there is one plan or no plan at
 *  all. `range`: the owner's own rep range for it, which holds in every routine (then only the number of sets can differ). */
export function planGroups(routines: readonly PlanRoutine[], templateId: string, range: { repMin: number; repMax: number } | null): PlanGroup[] {
  const groups = new Map<string, { routines: PlanRoutine[]; target: RoutineTarget }>()
  const without: PlanRoutine[] = []
  for (const r of routines) {
    const listed = (r.exercises ?? []).filter(e => e.exercise_template_id === templateId)
    if (listed.length === 0) continue
    const target = listed.map(e => routineTargetFromSets(e.sets ?? [])).find(t => t != null)
    if (!target) { without.push(r); continue }
    const key = `${range?.repMin ?? target.repMin}-${range?.repMax ?? target.repMax}×${target.targetSets}`
    const group = groups.get(key)
    if (group) group.routines.push(r)
    else groups.set(key, { routines: [r], target })
  }
  if (groups.size < 2) return []
  // A routine that names the exercise without any reps goes with the first plan, as it always did.
  return [...groups.values()].map((g, i) => {
    const all = i === 0 ? [...g.routines, ...without] : g.routines
    return { routineIds: all.map(r => r.id), label: all.map(r => r.title.trim() || 'Untitled routine').join(' / '), target: g.target }
  })
}

type Named = Pick<ExerciseProgressResult, 'exerciseTemplateId' | 'plan'>

/** One name per result: the exercise's, with its routine when there is more than one plan. */
export const resultTitle = (r: Named, exerciseTitle: string): string => (r.plan ? `${exerciseTitle} · ${r.plan.label}` : exerciseTitle)
export const resultKey = (r: Named): string => (r.plan ? `${r.exerciseTemplateId}@${r.plan.routineIds[0]}` : r.exerciseTemplateId)

const inPlan = (plan: ExercisePlan, sessions: readonly CanonicalExerciseSession[]) =>
  sessions.filter(s => s.routineId != null && plan.routineIds.includes(s.routineId))

/** The sessions a result was made from. */
export const sessionsOfResult = (r: Named, all: readonly CanonicalExerciseSession[]): readonly CanonicalExerciseSession[] => (r.plan ? inPlan(r.plan, all) : all)

interface Results { decisions: readonly ExerciseProgressResult[]; plansByTemplateId: ReadonlyMap<string, readonly ExercisePlan[]> }

/** What the engine says about an exercise in one routine; undefined when that plan was never done. */
export function resultInRoutine(p: Results, templateId: string, routineId: string): ExerciseProgressResult | undefined {
  return p.decisions.find(d => d.exerciseTemplateId === templateId && (!p.plansByTemplateId.has(templateId) || !!d.plan?.routineIds.includes(routineId)))
}

/** The sessions that count for an exercise in one routine: those of its own plan (all of them for a routine that has none). */
export function sessionsInRoutine(p: Results, templateId: string, routineId: string, all: readonly CanonicalExerciseSession[]): readonly CanonicalExerciseSession[] {
  const plan = p.plansByTemplateId.get(templateId)?.find(x => x.routineIds.includes(routineId))
  return plan ? inPlan(plan, all) : all
}
