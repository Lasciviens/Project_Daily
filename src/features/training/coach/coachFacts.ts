import { resultTitle } from '../exercisePlans'
import { actionLabel, workloadLabel } from '../progress-engine'
import { labelForSlug } from '../muscleMap'
import { VOLUME_MIN_SETS, volumeBandOf } from '../plan/volumeBands'
import { leanLabel, PAIR_META, ratioText, type BalancePair } from '../plan/muscleBalance'
import { nextTargetText, type CoachData } from './coachFormat'
import { mondayOfStr, shiftDateStr } from '../../../shared/utils/dateUtils'
import { formatDate } from '../../../shared/utils/dateFormat'

// ─────────────────────────────────────────────────────────────────────────────
//  The PT assessment's decisions, made by code (AI last, docs/features/ai.md).
//
//  What the daily assessment used to leave to the model, "is today a rest day?", "is a muscle past its ceiling?",
//  "which one lift comes first?", is an if-then on the numbers the app already has. So code decides it here, and the
//  `coach_assessment` job gets the verdicts as figures to explain, next to the snapshot (formatPtSnapshot) they
//  came from. The model's part is what code cannot do: read the owner's own words (pain, motivation), pick what to
//  say first, and write a few calm sentences that follow the verdicts (never against them).
//
//  Sleep alone never cancels a session (science.md, sleep): a short night costs about a rep, two very short ones or "very
//  tired" offer the short session. Until 26.12.2026 the rules called a "technique day" and a "rest day" there. The deload cue follows S31 in docs/training/science.md — offered, never forced — and high weekly volume alone is never
//  one (S18: high volume is not an error). Each threshold is one constant below. Pure: no React, no I/O
//  (scripts/verify-coach-context.cjs).
// ─────────────────────────────────────────────────────────────────────────────

/** The four feelings the screen offers. These English words are the stored values of `pt_assessments.feeling`. */
export const PT_FEELINGS = ['undertrained', 'normal', 'tired', 'very tired'] as const
export type PtFeeling = typeof PT_FEELINGS[number]

/**
 * Rows saved before 22.11.2026 hold the Turkish words (everything saved is English since the owner's rule of that
 * day). Reads accept both; new writes are English. Remove once the owner has run the one-off conversion in
 * docs/deploy-checklist.md.
 */
const LEGACY_FEELINGS: Record<string, PtFeeling> = { 'az çalıştım': 'undertrained', yorgunum: 'tired', 'çok yorgunum': 'very tired' }

/** A stored feeling as one of the four English words; a word nobody knows stays as it is (null: not a feeling). */
export function feelingOf(stored: unknown): PtFeeling | null {
  if (typeof stored !== 'string') return null
  if ((PT_FEELINGS as readonly string[]).includes(stored)) return stored as PtFeeling
  return Object.prototype.hasOwnProperty.call(LEGACY_FEELINGS, stored) ? LEGACY_FEELINGS[stored] : null
}

export const SHORT_NIGHT_HOURS = 6
export const VERY_SHORT_NIGHT_HOURS = 5
/** Decisions that mean a lift went backwards (or its load was cut) — listed as "down". */
const REGRESSION_ACTIONS: readonly string[] = ['WATCH_FOR_REGRESSION', 'REVIEW_LOAD_REDUCTION']
/** S31(b): a lift whose numbers have not risen at its load (a plateau, or falling reps). */
const STALLED_ACTIONS: readonly string[] = ['WATCH_FOR_PLATEAU', 'WATCH_FOR_REGRESSION']
/** The one lift to name when nothing is ready: a step back first, then a watch flag. */
const WATCH_ACTIONS: readonly string[] = ['STEP_BACK', 'WATCH_FOR_PLATEAU', 'WATCH_FOR_REGRESSION', 'REVIEW_LOAD_REDUCTION']
/** The lifts to push: two sessions at the top of the range (Add weight), or Almost (reps first, or jump). */
const READY_ACTIONS: readonly string[] = ['READY_TO_INCREASE', 'ALMOST_READY']

/** S31(a): after this many weeks without an easy week the calendar alone is worth a quiet line, never an offer. */
export const DELOAD_AFTER_WEEKS = 8
/** S31(b): this many stalled lifts at once (the app doesn't know which lifts are "main", so one is not enough). */
export const DELOAD_STALLED_LIFTS = 2
/** How far back the easy-week count looks (the coach's training history is 6 months). */
const EASY_WEEK_LOOKBACK = 26

/** One workout for the easy-week count: its day and how many working sets it had. */
export interface SessionLoad { date: string; sets: number }

/** Working sets per workout day (a warm-up is none), for `weeksSinceEasyWeek`. */
export function sessionLoads(sets: readonly { workout_id: string; date: string; set_type: string }[]): SessionLoad[] {
  const byWorkout = new Map<string, SessionLoad>()
  for (const s of sets) {
    const w = byWorkout.get(s.workout_id) ?? { date: s.date, sets: 0 }
    if (s.set_type !== 'warmup') w.sets++
    byWorkout.set(s.workout_id, w)
  }
  return [...byWorkout.values()]
}

/** The working sets a planned week holds: the current routines' own average, once per planned session. Null without either. */
export function plannedWeeklySets(routines: readonly { exercises?: readonly { sets?: readonly { type: string }[] }[] }[], targetPerWeek: number | null | undefined): number | null {
  const perRoutine = routines.map(r => (r.exercises ?? []).reduce((n, e) => n + (e.sets ?? []).filter(s => s.type !== 'warmup').length, 0)).filter(n => n > 0)
  if (!targetPerWeek || targetPerWeek <= 0 || perRoutine.length === 0) return null
  return perRoutine.reduce((a, b) => a + b, 0) / perRoutine.length * targetPerWeek
}

/**
 * S31(a) + S32: complete Monday–Sunday weeks in a row, newest first, each with more than half of the planned sessions and
 * more than half of the planned sets. A week with half or fewer of either counts as easy (S32) and ends the run. Null
 * without a weekly target (nothing to compare); without `plannedSets` only the sessions are counted.
 */
export function weeksSinceEasyWeek(sessions: readonly SessionLoad[], today: string, targetPerWeek: number | null | undefined, plannedSets: number | null = null): number | null {
  if (!targetPerWeek || targetPerWeek <= 0) return null
  const perWeek = new Map<string, { sessions: number; sets: number }>()
  for (const s of sessions) {
    const week = perWeek.get(mondayOfStr(s.date)) ?? { sessions: 0, sets: 0 }
    week.sessions++
    week.sets += s.sets
    perWeek.set(mondayOfStr(s.date), week)
  }
  let weeks = 0
  for (let start = shiftDateStr(mondayOfStr(today), -7); weeks < EASY_WEEK_LOOKBACK; start = shiftDateStr(start, -7)) {
    const week = perWeek.get(start) ?? { sessions: 0, sets: 0 }
    if (week.sessions * 2 <= targetPerWeek || (plannedSets != null && week.sets * 2 <= plannedSets)) break
    weeks++
  }
  return weeks
}

/** The engine's decisions S31(b) reads: lifts not rising at their load, and lifts down. */
export function stalledAndDown(decisions: readonly { currentAction: string; exerciseTemplateId?: string }[]): { stalled: number; regression: number } {
  // Exercises are counted: one planned differently in two routines has two results.
  const count = (actions: readonly string[]) => new Set(decisions.flatMap((r, i) => (actions.includes(r.currentAction) ? [r.exerciseTemplateId ?? i] : []))).size
  return { stalled: count(STALLED_ACTIONS), regression: count(REGRESSION_ACTIONS) }
}

/**
 * S31 — when to offer an easy week (offered, never forced). It takes a sign: lifts stalled at their load (S31(b)), very
 * tired while a lift is stalled or down, or the program-level workload review (several lifts declining). The calendar is
 * no sign by itself (S31(a)): beside one it is named, alone it is `easyWeekNote`'s quiet line. High volume alone is never
 * a cue (S18). The ONE rule: the coach's verdict and the Results tab's Consistency card both call it (`feeling` null where
 * none was given).
 */
export function easyWeekReasons(i: { weeksSinceEasy: number | null; stalled: number; regression: number; feeling: PtFeeling | null; workloadReview: boolean }): string[] {
  const out: string[] = []
  if (i.stalled >= DELOAD_STALLED_LIFTS) out.push(`${i.stalled} lifts not rising at their load`)
  if (i.feeling === 'very tired' && (i.stalled > 0 || i.regression > 0)) out.push('very tired, with a lift stalled or down')
  if (i.workloadReview) out.push(`program workload: ${workloadLabel('review_workload')}`)
  if (out.length > 0 && i.weeksSinceEasy != null && i.weeksSinceEasy >= DELOAD_AFTER_WEEKS) out.push(`${i.weeksSinceEasy} weeks without an easy week`)
  return out
}

/** The calendar alone (S31(a)): one quiet line, no offer. Null while it is short, or while there is a sign (then the offer says it). */
export function easyWeekNote(weeksSinceEasy: number | null, reasons: readonly string[]): string | null {
  if (reasons.length > 0 || weeksSinceEasy == null || weeksSinceEasy < DELOAD_AFTER_WEEKS) return null
  return `${weeksSinceEasy} weeks without an easy week. No need for one while your lifts move.`
}

/** `expect_less`: do the session, about a rep less is normal. `short_session`: the same, and the short version is offered. */
export type RecoveryGate = 'short_session' | 'expect_less' | 'normal' | 'no_sleep_data'

export interface PtVerdicts {
  recovery: {
    gate: RecoveryGate
    lastNightHours: number | null
    /** The night's day, when it is not today's. */
    lastNightDate: string | null
    sevenNightAverage: number | null
    /** Why the gate is not "normal", in a clause. */
    reason: string
  }
  workloadReview: boolean
  regressionLifts: string[]
  /** S31(b): lifts not rising at their load (plateau or falling reps). */
  stalledLifts: string[]
  /** S31(a): complete weeks in a row without an easy week, or null without a weekly target. */
  weeksSinceEasy: number | null
  /** S31: offer an easy week (about half the sets, same sessions) — never forced. */
  deloadCue: boolean
  /** Why the cue is on, in short clauses; empty when it is off. */
  deloadReasons: string[]
  /** Many weeks without an easy week and no sign that one is needed (`easyWeekNote`). */
  easyWeekNote: string | null
  /** Muscles under S18's minimum of 4 hard sets a week (plan/volumeBands.ts) that no limitation restricts, fewest first. */
  belowMinimum: { muscle: string; sets: number; min: number }[]
  /** The one lift for the next session: the first to add weight (or Almost), else a step back, else a watch flag. */
  priority: { exercise: string; action: string; actionTitle: string; next: string | null } | null
  /** Push:pull and quad:hamstring ratios where a side is heavy. */
  balanceFlags: string[]
  /** Routines of the program not done for 7+ days. */
  missed: string[]
}

const round1 = (n: number) => Math.round(n * 10) / 10

function recoveryOf(d: CoachData, feeling: PtFeeling): PtVerdicts['recovery'] {
  const nights = [...d.sleep].sort((a, b) => a.date.localeCompare(b.date))
  const last = nights[nights.length - 1]
  // How someone feels says more than any sensor: "very tired" offers the short session, whatever the night was.
  const veryTired = feeling === 'very tired' ? 'very tired' : ''
  if (!last) return { gate: veryTired ? 'short_session' : 'no_sleep_data', lastNightHours: null, lastNightDate: null, sevenNightAverage: null, reason: veryTired || 'no sleep data' }
  const recent = nights.slice(-7)
  const average = recent.reduce((sum, n) => sum + n.total, 0) / recent.length
  const base = {
    lastNightHours: round1(last.total), lastNightDate: last.date === d.today ? null : last.date, sevenNightAverage: round1(average),
  }
  const before = nights[nights.length - 2]
  if (last.total < VERY_SHORT_NIGHT_HOURS && before && before.total < VERY_SHORT_NIGHT_HOURS) {
    return { gate: 'short_session', ...base, reason: `under ${VERY_SHORT_NIGHT_HOURS} h two nights running` }
  }
  if (veryTired) return { gate: 'short_session', ...base, reason: veryTired }
  if (last.total < SHORT_NIGHT_HOURS) return { gate: 'expect_less', ...base, reason: `last night was under ${SHORT_NIGHT_HOURS} h` }
  return { gate: 'normal', ...base, reason: '' }
}

/** Every verdict the assessment rules decide from the numbers. */
export function ptVerdicts(d: CoachData, feeling: PtFeeling): PtVerdicts {
  const recovery = recoveryOf(d, feeling)
  const workloadReview = d.progress.program?.workload === 'review_workload'
  const titleOf = (id: string) => d.progress.titleById.get(id) ?? id
  const liftsWith = (actions: readonly string[]) => [...new Set(d.progress.decisions.filter(r => actions.includes(r.currentAction)).map(r => titleOf(r.exerciseTemplateId)))]
  const regressionLifts = liftsWith(REGRESSION_ACTIONS)
  const stalledLifts = liftsWith(STALLED_ACTIONS)
  const target = d.profile?.training_days_per_week
  const weeksSinceEasy = weeksSinceEasyWeek(d.sessions.map(s => ({ date: s.date, sets: s.workingSets })), d.today, target, plannedWeeklySets(d.progress.activeRoutines, target))

  const deloadReasons = easyWeekReasons({ weeksSinceEasy, stalled: stalledLifts.length, regression: regressionLifts.length, feeling, workloadReview })
  const belowMinimum = d.weeklyMuscleSets
    .filter(m => !m.restriction && volumeBandOf(m.sets).id === 'below')
    .map(m => ({ muscle: labelForSlug(m.slug), sets: round1(m.sets), min: VOLUME_MIN_SETS }))
    .sort((a, b) => a.sets - b.sets)

  const pick = d.progress.decisions.find(r => READY_ACTIONS.includes(r.currentAction)) ?? d.progress.decisions.find(r => WATCH_ACTIONS.includes(r.currentAction))
  const priority = pick
    ? {
        exercise: resultTitle(pick, titleOf(pick.exerciseTemplateId)),
        action: pick.currentAction, actionTitle: actionLabel(pick.currentAction, pick.metricKind), next: nextTargetText(pick),
      }
    : null

  const balanceFlags: string[] = []
  const balance = d.balance
  if (balance) {
    for (const pair of ['pushPull', 'quadHam'] as BalancePair[]) {
      const done = balance.done[pair]
      // Push- and quad-heavy are worth fixing; the other way round rarely matters (the PT rules' own).
      if (done.lean === 'a') {
        const planned = balance.planned?.[pair]
        balanceFlags.push(`${PAIR_META[pair].label}: done ${ratioText(done)} (${leanLabel(done)})${planned ? `, planned ${ratioText(planned)} (${leanLabel(planned)})` : ''}`)
      }
    }
  }
  return {
    recovery, workloadReview, regressionLifts, stalledLifts, weeksSinceEasy,
    deloadCue: deloadReasons.length > 0, deloadReasons, easyWeekNote: easyWeekNote(weeksSinceEasy, deloadReasons),
    belowMinimum, priority, balanceFlags,
    missed: (d.missedSessions ?? []).map(m => `${m.title} (planned ${formatDate(m.date)}, ${m.state === 'skipped' ? 'skipped' : 'still open'})`),
  }
}

/** The verdicts as the text the job reads: one labelled line each, a fixed vocabulary the job's instructions name. */
export function formatPtVerdicts(v: PtVerdicts): string {
  const lines: string[] = []
  const r = v.recovery
  const night = r.lastNightHours === null ? '' : ` · last night ${r.lastNightHours} h${r.lastNightDate ? ` (${r.lastNightDate})` : ''}, seven-night average ${r.sevenNightAverage} h`
  lines.push(`RECOVERY: ${r.gate}${r.reason ? ` (${r.reason})` : ''}${night}`)
  lines.push(`OVERREACH: ${v.deloadCue ? `deload cue (${v.deloadReasons.join('; ')})` : v.easyWeekNote ? `none (${v.easyWeekNote.replace(/\.$/, '')})` : 'none'}${v.stalledLifts.length ? ` · stalled: ${v.stalledLifts.join(', ')}` : ''}${v.regressionLifts.length ? ` · down: ${v.regressionLifts.join(', ')}` : ''}`)
  lines.push(`PRIORITY: ${v.priority ? `${v.priority.exercise} — ${v.priority.action} "${v.priority.actionTitle}"${v.priority.next ? ` · next: ${v.priority.next}` : ''}` : 'none (no decision to act on)'}`)
  lines.push(`BELOW MINIMUM VOLUME: ${v.belowMinimum.length ? v.belowMinimum.slice(0, 4).map(b => `${b.muscle} ${b.sets}/${b.min}`).join(', ') : 'none'}`)
  lines.push(`IMBALANCE: ${v.balanceFlags.length ? v.balanceFlags.join('; ') : 'none'}`)
  lines.push(`MISSED: ${v.missed.length ? v.missed.join(', ') : 'none'}`)
  return lines.join('\n')
}
