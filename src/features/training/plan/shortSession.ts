// A short version of the next session, for a day with little time (owner, 26.12.2026: "Do rest as well"): the same
// weights, fewer sets. Pure; verify-short-session.
//
// The weights are the rows' own targets (the progress engine's), never less: when sets are cut, the first ones stay. The
// first exercise and the ones that train several joints at once keep most, because they train the most muscle in the least
// time; single-joint ones go first. How many sets each keeps is the app's own choice (docs/features/training.md).

import type { ProgressSetRow } from '../progressAggregate'
import { formatSetTargets } from '../progress-engine/format'
import { slugForHevyGroup } from '../muscleMap'
import { aggregateVolume, buildTplById, volumeRowsFromSets } from '../components/muscles/muscleVolumeModel'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { isWorking } from './hevyTargets'
import { routineLoadsText, type PlanRow, type RoutineExerciseInput } from './sessionPlan'
import { VOLUME_TARGET } from './volumeBands'
import { formatDurationMinutes } from '../../../shared/utils/formatDuration'

export interface MuscleTemplate { id: string; title: string; primary_muscle_group: string | null; secondary_muscle_groups?: string[] | null }

const FIRST_SETS = 2
/** How many of the other compound exercises keep two sets; the ones after them keep one. */
const TWO_SETS_FOR = 2
/** A single-joint exercise only comes along while the session keeps fewer exercises than this. */
const FULL_AT = 4
/** Getting there and warming up take as long as ever. */
export const START_MINUTES = 8

// ── Compound or isolation ───────────────────────────────────────────────────
// Hevy says which muscles an exercise trains, not how it moves, so the joint each muscle mainly moves stands in for that:
// two joints or more = compound. Its limits:
//  - Hevy's lists are uneven. A hip thrust that names only the hamstrings beside the glutes moves one joint here, and an
//    incline press that names only the shoulders does too: one set instead of two, never a wrong weight.
//  - calves, forearms and neck say nothing (they are named as grip or as helpers of the knee), and a core exercise is
//    never compound, whatever else it names.
//  - an exercise with no muscles (a custom one, one never logged) counts as isolation.
const JOINT: Record<string, string> = {
  chest: 'shoulder', shoulders: 'shoulder', lats: 'shoulder', upper_back: 'shoulder', traps: 'shoulder',
  biceps: 'elbow', triceps: 'elbow', lower_back: 'spine', abdominals: 'spine',
  glutes: 'hip', hamstrings: 'hip', adductors: 'hip', abductors: 'hip', quadriceps: 'knee',
}

export function isCompound(t: Pick<MuscleTemplate, 'primary_muscle_group' | 'secondary_muscle_groups'> | undefined): boolean {
  const main = t?.primary_muscle_group
  if (main === 'full_body') return true
  if (!main || main === 'abdominals' || !JOINT[main]) return false
  return new Set([main, ...t.secondary_muscle_groups ?? []].map(m => JOINT[m]).filter(Boolean)).size > 1
}

/** Hard sets per muscle in the last 7 days, counted as every volume screen counts them (direct 1, helper 0.5). */
export function hardSets(sets: readonly ProgressSetRow[], templates: readonly MuscleTemplate[], today: string): ReadonlyMap<string, number> {
  const { perSlug } = aggregateVolume(volumeRowsFromSets(sets, shiftDateStr(today, -6), today), buildTplById(templates))
  return new Map(Object.entries(perSlug).map(([slug, a]) => [slug, a.credited]))
}

// ── The short session ───────────────────────────────────────────────────────

export interface ShortRow {
  templateId: string
  title: string
  order: number
  /** Working sets it keeps; 0 = left out. */
  keep: number
  planned: number
  /** What is lifted ("182.5 kg × 10/10"), for one that stays. */
  line: string | null
  /** In the routine twice: which of the two a target is for would be a guess, so neither goes along. */
  twice: boolean
}
/** What the server is sent for one exercise; a null weight leaves the routine's own. */
export interface KeptExercise { exercise_template_id: string; sets: number; weights: (number | null)[] }
export interface ShortSession {
  rows: ShortRow[]
  exercises: KeptExercise[]
  keptSets: number
  plannedSets: number
  /** About how long it takes, and what the full one usually takes; null when that is not known. */
  minutes: number | null
  usual: number | null
}

/** `rows` are the routine's own, in its order (buildSessionPlan). null: nothing to make shorter, or no target to keep. */
export function shortSession({ exercises, rows, templates, setsOfMuscle, usual }: {
  exercises: readonly RoutineExerciseInput[]
  rows: readonly PlanRow[]
  templates: readonly MuscleTemplate[]
  setsOfMuscle: ReadonlyMap<string, number>
  usual: number | null
}): ShortSession | null {
  const template = new Map(templates.map(t => [t.id, t]))
  const inOrder = [...exercises].sort((a, b) => a.index - b.index)
  const list = rows.map((row, i) => {
    const sets = inOrder[i]?.exercise_template_id === row.templateId ? inOrder[i].sets ?? [] : []
    return { row, working: sets.filter(isWorking), twice: rows.filter(r => r.templateId === row.templateId).length > 1, keep: 0 }
  })

  const able = list.filter(x => x.working.length > 0 && !x.twice)
  const give = (x: typeof able[number], n: number) => { x.keep = Math.min(n, x.working.length) }
  const [first, ...others] = able
  if (!first) return null
  give(first, FIRST_SETS)
  const compound = others.filter(x => isCompound(template.get(x.row.templateId)))
  compound.forEach((x, i) => give(x, i < TWO_SETS_FOR ? 2 : 1))
  let kept = 1 + compound.length
  for (const x of others) {
    if (compound.includes(x) || kept >= FULL_AT) continue
    const muscle = slugForHevyGroup(template.get(x.row.templateId)?.primary_muscle_group)
    if (muscle && (setsOfMuscle.get(muscle) ?? 0) >= VOLUME_TARGET.min) continue
    give(x, 1)
    kept++
  }

  const count = (pick: (x: typeof list[number]) => number) => list.reduce((n, x) => n + pick(x), 0)
  const keptSets = count(x => x.keep), plannedSets = count(x => x.working.length)
  const goes = list.filter(x => x.keep > 0)
  // The engine's sets, one for one with the routine's; another number of them would be another plan's (as in Send to Hevy).
  const targetsOf = (x: typeof list[number]) => {
    const targets = x.row.decision?.nextTargets?.nextSession.setTargets
    return targets?.length === x.working.length ? targets.slice(0, x.keep) : null
  }
  if (keptSets >= plannedSets || !goes.some(targetsOf)) return null

  return {
    rows: list.map(x => {
      const targets = x.keep > 0 ? targetsOf(x) : null
      return {
        templateId: x.row.templateId, title: x.row.title, order: x.row.order, keep: x.keep, planned: x.working.length, twice: x.twice,
        line: x.keep === 0 ? null : targets ? formatSetTargets(targets, x.row.metricKind)
          : routineLoadsText(x.working.slice(0, x.keep), x.row.metricKind) ?? 'As planned in the routine',
      }
    }),
    exercises: goes.map(x => ({ exercise_template_id: x.row.templateId, sets: x.keep, weights: targetsOf(x)?.map(t => t.weightKg) ?? x.working.slice(0, x.keep).map(() => null) })),
    keptSets, plannedSets, usual,
    minutes: usual == null ? null : Math.round(START_MINUTES + (usual - START_MINUTES) * keptSets / plannedSets),
  }
}

/** The line under the title: how long, or (not known yet) how many sets. */
export function shortWords(s: ShortSession): string {
  return s.minutes != null && s.usual != null ? `About ${formatDurationMinutes(s.minutes)} instead of ${formatDurationMinutes(s.usual)}` : `${s.keptSets} of ${s.plannedSets} sets`
}

export interface SentShort { title: string; skipped: { exercise_template_id: string; why: 'gone' | 'twice' }[] }

/** What to do now, and what did not come along. */
export function sentShortWords(sent: SentShort, titleOf: (id: string) => string): { done: string; left: string | null } {
  const why = { gone: 'is no longer in this routine in Hevy', twice: 'is in this routine twice' }
  return {
    done: `In Hevy, start “${sent.title}”`,
    left: sent.skipped.length === 0 ? null : `Not in it: ${sent.skipped.map(s => `${titleOf(s.exercise_template_id)} ${why[s.why]}`).join('; ')}.`,
  }
}
