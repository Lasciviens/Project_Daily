// A session's exercises, read as "what is different this time" (owner, 25.12.2026: "Go for 1 and 3"): the ones whose
// weight moves, with the reason; the ones that stay; and the ones the engine has no target for. Pure; it decides
// nothing — every call is the progress engine's (currentAction). verify-session-rows.

import type { CurrentAction } from '../progress-engine/types'
import type { PlanRow } from './sessionPlan'

const MOVES: readonly CurrentAction[] = ['READY_TO_INCREASE', 'STEP_BACK']
export interface SessionGroups { changes: PlanRow[]; same: PlanRow[]; planned: PlanRow[] }

export const isChange = (row: PlanRow): boolean => row.decision != null && MOVES.includes(row.decision.currentAction)

export function groupRows(rows: readonly PlanRow[]): SessionGroups {
  const out: SessionGroups = { changes: [], same: [], planned: [] }
  for (const r of rows) (isChange(r) ? out.changes : r.target ? out.same : out.planned).push(r)
  return out
}

/** The big line of a change: the new weight and reps, or what to do when there is no weight to add. */
export function changeTarget(row: PlanRow): string {
  return row.target ?? 'Add weight, or a harder variation'
}

/** Why it changes, from the last session's own numbers. */
export function changeReason(row: PlanRow): string {
  if (row.decision?.currentAction === 'STEP_BACK') return 'Back to the weight that worked: twice under your minimum after the jump. Not a setback.'
  const last = row.lastSets ? `Last time ${row.lastSets}: ` : ''
  const reason = `${last}the top of your range, twice in a row.`
  return reason.charAt(0).toUpperCase() + reason.slice(1)
}

/** One sentence for an exercise that stays and is not ordinary training; null for the rest. What is flat, dropping or
 *  lighter has the engine's own alert (nextSession.buildTrainingAlerts), which goes first. */
const STAY_NOTE: Partial<Record<CurrentAction, string>> = {
  REPEAT_AT_TOP: 'Top of your range: once more, then up.',
  NEW_WEIGHT: 'Just moved up: fewer reps are normal.',
  ALMOST_READY: 'Reps first: the next weight is a big step.',
  CONFIRM_AT_CURRENT_LOAD: 'Do every planned set, so the next step is clear.',
  LOG_COMPARABLE_SESSION: 'Last time could not be compared: use one weight for all sets.',
}
/** Said on the row whatever its group: the one target the engine has may be the other routine's. */
export const otherPlanNote = (row: PlanRow): string | null => (row.otherPlan ? `Planned differently in ${row.otherPlan}: check the target.` : null)

export function stayNote(row: PlanRow): string | null {
  return (row.decision && STAY_NOTE[row.decision.currentAction]) ?? null
}

export const changesLabel = (n: number): string => `${n} ${n === 1 ? 'change' : 'changes'}`

// ── How long it usually takes ───────────────────────────────────────────────

export interface WorkoutTime { id: string; routine_id: string | null; start_time: string | null; end_time?: string | null }

const LAST_N = 6
const AT_LEAST = 3
/** Shorter or longer than this is a workout started by mistake, or one never ended. */
const MIN_MINUTES = 10
const MAX_MINUTES = 240

/** The middle one of the routine's last six workouts, in minutes; null with fewer than three. */
export function usualMinutes(workouts: readonly WorkoutTime[], routineId: string): number | null {
  const minutes = workouts
    .filter(w => w.routine_id === routineId && w.start_time && w.end_time)
    .sort((a, b) => (b.start_time as string).localeCompare(a.start_time as string))
    .map(w => Math.round((Date.parse(w.end_time as string) - Date.parse(w.start_time as string)) / 60_000))
    .filter(m => m >= MIN_MINUTES && m <= MAX_MINUTES)
    .slice(0, LAST_N)
    .sort((a, b) => a - b)
  if (minutes.length < AT_LEAST) return null
  const mid = minutes.length >> 1
  return minutes.length % 2 ? minutes[mid] : Math.round((minutes[mid - 1] + minutes[mid]) / 2)
}
