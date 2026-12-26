// The review every 8 weeks (owner, 26.12.2026: "Do rest as well", with the picture of it): keep, change or drop each
// exercise, one suggested change, and a look back four weeks later. Pure; verify-block-review.
//
// It works out no number of its own. Sessions come from the week model (results.tallyWeeks), up / down / no clear change
// from the Main lifts card's rule and noise band (results.mainLiftTrend, S16), a plateau and falling reps from the
// progress engine (S13), sets per muscle from the volume model (S18), the easy week from the coach's own rule (S31). A
// short session is left out of every comparison (the engine's sessions hold none; judgedSets) and stays in the sessions
// done and the weekly sets. What is new is the word for each exercise, the ladder (S35) and the look back.

import { est1RM, judgedSets, metricKindForExerciseType, mondayOf, type ProgressMetricKind, type ProgressSetRow } from '../progressAggregate'
import { resultInRoutine, resultKey, resultTitle, sessionsInRoutine } from '../exercisePlans'
import { bestComparableSet, buildLoadCycles, buildRepresentativePoints, formatKg, formatSessionSets, isPositiveLoadChange } from '../progress-engine'
import type { CanonicalExerciseSession, CanonicalSet, ExercisePlan, ExerciseProgressResult } from '../progress-engine/types'
import { easyWeekReasons, sessionLoads, stalledAndDown } from '../coach/coachFacts'
import { STILL_BAND, type Phase } from '../../health/goal/bodyGoal'
import { aggregateVolume, buildTplById, volumeRowsFromSets } from '../components/muscles/muscleVolumeModel'
import { bodyweightOverWindow, exerciseSeries, liftChange, shiftDays, type SessionValue, type TemplateInfo } from './improvement'
import { ARROW_MIN_DAYS, ARROW_MIN_SESSIONS, mainLiftTrend, weeklyMuscleSets, type Arrow, type RepsTrend, type WeeksTally } from './results'
import type { TrainingWeek } from './sessionState'
import { isCompound } from './shortSession'
import { VOLUME_MIN_SETS, VOLUME_TARGET, wholeSets } from './volumeBands'
import { changeTitle, type ReviewChange } from './reviewChange'
import { formatSeconds } from '../../../shared/utils/formatDuration'

/** The block: every 8 weeks, as in the plan the owner approved. */
export const REVIEW_WEEKS = 8
/** The shortest block that can be read: a lift trained once a week needs 4 weeks for its 4 sessions (S13). */
export const SHORTEST_WEEKS = 4
/** The first review waits for this many full weeks with sessions (app choice: two short of a block, enough to judge). */
export const FIRST_REVIEW_WEEKS = 6
/** Under this share of the sessions done, the plan was not really tried (app choice; S32 calls half a week an easy one). */
export const FAIR_SHARE = 0.6
/** Drop?: left out in at least half of the routine's last 6 workouts, and only with 4 of them to look at (app choice). */
export const LEFT_OUT_LAST = 6
export const LEFT_OUT_MIN = 4
export const LEFT_OUT_SHARE = 0.5
/** The ladder (S35), step 1: a planned rest under 2 min. */
export const REST_SECONDS = 120
/** …and only where the last set has at least 30 % fewer reps than the first, at one weight (app choice: it picks the
 *  lifts to offer it for, it proves nothing about the rest). */
export const REP_DROP_SHARE = 0.3
/** Step 2 (S35), a compound lift only: third or later in its routine (place 0 is the first; app choice). */
export const LATE_PLACE = 2
/** Step 3 (S35): under 10 sets a week (VOLUME_TARGET, S18), and under this many for the muscle in that session (app choice). */
export const SESSION_SETS_MAX = 11
/** The look back: 4 weeks after the change, and only with 3 sessions since (app choice; a lift is done about weekly). */
export const CHECK_DAYS = 28
export const CHECK_MIN_SESSIONS = 3
/** Nothing to change yet: the next look (app choice, the same 4 weeks). */
export const LOOK_AGAIN_DAYS = 28

const dayDiff = (from: string, to: string): number =>
  Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000)

// ── When ────────────────────────────────────────────────────────────────────

export interface ReviewWindow { from: string; to: string; weeks: number }

/** The last 8 full weeks (Monday to Sunday) before this week, or the ones since the last review; never under 4. */
export function reviewWindow(today: string, lastTo: string | null): ReviewWindow {
  const to = shiftDays(mondayOf(today), -1)
  const since = lastTo ? Math.floor(dayDiff(lastTo, to) / 7) : REVIEW_WEEKS
  const weeks = Math.min(REVIEW_WEEKS, Math.max(SHORTEST_WEEKS, since))
  return { from: shiftDays(to, 1 - weeks * 7), to, weeks }
}

/** `not_done`: an easy week that never came, so there is nothing to compare. */
export type ReviewOutcome = 'helped' | 'no_difference' | 'worse' | 'not_done'

/** A stored review, as the rules read it. `day`: the local day it was decided. */
export interface StoredReview {
  id: string
  day: string
  to_date: string
  decision: 'accepted' | 'declined' | 'none'
  change: ReviewChange | null
  /** Accepted: the day to check it. None: the day to look again, when that is sooner than the next block. */
  check_on: string | null
  outcome: ReviewOutcome | null
}

export interface ReviewCheck { outcome: ReviewOutcome; words: string | null }

export type ReviewStage =
  /** No review yet, and too few weeks with sessions for one. */
  | { kind: 'soon'; weeks: number }
  | { kind: 'wait'; next: string }
  /** A change is being tried; `sessions` once its day has come and there are too few to tell. */
  | { kind: 'trying'; review: StoredReview; change: ReviewChange; checkOn: string; sessions: number | null }
  | { kind: 'check'; review: StoredReview; change: ReviewChange; check: ReviewCheck }
  | { kind: 'due' }

/** What the page shows now. A change being tried comes first: one change at a time. */
export function reviewStage(i: { today: string; last: StoredReview | null; weeksTrained: number; look: { sessions: number; check: ReviewCheck | null } | null }): ReviewStage {
  const { today, last } = i
  if (!last) return i.weeksTrained >= FIRST_REVIEW_WEEKS ? { kind: 'due' } : { kind: 'soon', weeks: i.weeksTrained }
  const next = last.decision === 'none' && last.check_on ? last.check_on : shiftDays(last.day, REVIEW_WEEKS * 7)
  if (last.decision === 'accepted' && last.change && last.check_on && !last.outcome) {
    const trying = { kind: 'trying' as const, review: last, change: last.change, checkOn: last.check_on }
    if (today < last.check_on) return { ...trying, sessions: null }
    if (i.look?.check) return { kind: 'check', review: last, change: last.change, check: i.look.check }
    if (today < next) return { ...trying, sessions: i.look?.sessions ?? 0 }
  }
  return today >= next ? { kind: 'due' } : { kind: 'wait', next }
}

/** Was the plan tried? A session not done within its week is skipped in the database and leaves "done of planned"
 *  (weekCount), so the skipped ones count here. */
export function fairTest(t: Pick<WeeksTally, 'done' | 'planned' | 'skipped'>): boolean {
  const all = t.planned + t.skipped
  return all > 0 && t.done / all >= FAIR_SHARE
}

/** Losing weight on purpose: the goal is a cut, and the scale moved down over the block (the goal page's own "not
 *  moving" band). A lift that holds is then a good result. */
export function losingOnPurpose(phase: Phase | null, weights: readonly { date: string; kg: number }[], today: string, weeks: number): boolean {
  if (phase !== 'cut') return false
  const w = bodyweightOverWindow(weights, today, weeks)
  return w != null && ((w.deltaKg / w.startKg) * 100) / weeks < -STILL_BAND
}

// ── One word for each exercise ──────────────────────────────────────────────

interface RoutineExercise {
  exercise_template_id: string; title: string; index: number
  rest_seconds?: string | number | null; supersets_id?: number | null; sets?: readonly { type: string }[]
}
export interface ReviewRoutine { id: string; title: string; exercises?: readonly RoutineExercise[] }

export interface ReviewInput {
  today: string
  window: ReviewWindow
  /** The current program's routines, in the program's order. */
  routines: readonly ReviewRoutine[]
  /** The progress engine's results (ProgressData). */
  progress: {
    decisions: readonly ExerciseProgressResult[]
    plansByTemplateId: ReadonlyMap<string, readonly ExercisePlan[]>
    sessionsByTemplateId: ReadonlyMap<string, readonly CanonicalExerciseSession[]>
    titleById: ReadonlyMap<string, string>
    /** The program-level workload review (several lifts declining), one of S31's signs. */
    workloadReview: boolean
  }
  history: { sets: readonly ProgressSetRow[]; templates: readonly (TemplateInfo & { primary_muscle_group: string | null; secondary_muscle_groups?: string[] | null })[] }
  losing: boolean
  /** The muscles an active limitation reaches (muscleMap.restrictionsBySlug): never told to add sets. */
  restrictions: ReadonlyMap<string, { weight: 'avoid' | 'limit' }>
}

export type ReviewWord = 'keep' | 'change' | 'drop' | 'early'
export interface ReviewRow { key: string; title: string; word: ReviewWord; why: string }

/** An exercise in one routine. */
interface Spot { routine: ReviewRoutine; place: number; exercise: RoutineExercise; twice: boolean }
/** One result of the program: an exercise, or one of its plans when its routines plan it differently. */
interface Lift { key: string; templateId: string; title: string; name: string; result: ExerciseProgressResult | undefined; sessions: readonly CanonicalExerciseSession[]; spots: Spot[] }

const routineName = (r: ReviewRoutine): string => r.title.trim() || 'Untitled routine'
const withoutEquipment = (title: string): string => title.replace(/\s*\([^()]*\)\s*$/, '') || title

/** The plan's exercises: each routine's first one before the others, else in the routines' order. */
function liftsOf(routines: readonly ReviewRoutine[], p: ReviewInput['progress']): Lift[] {
  const lifts = new Map<string, Lift>()
  for (const routine of routines) {
    const inOrder = [...routine.exercises ?? []].sort((a, b) => a.index - b.index)
    const ids = inOrder.map(e => e.exercise_template_id)
    inOrder.forEach((exercise, place) => {
      const id = exercise.exercise_template_id
      if (ids.indexOf(id) !== place) return
      const plan = p.plansByTemplateId.get(id)?.find(x => x.routineIds.includes(routine.id))
      const named = { exerciseTemplateId: id, ...(plan && { plan }) }
      const spot = { routine, place, exercise, twice: ids.lastIndexOf(id) !== place }
      const known = lifts.get(resultKey(named))
      if (known) { known.spots.push(spot); return }
      const title = p.titleById.get(id) ?? exercise.title
      lifts.set(resultKey(named), {
        key: resultKey(named), templateId: id, title: resultTitle(named, title), name: title,
        result: resultInRoutine({ decisions: p.decisions, plansByTemplateId: p.plansByTemplateId }, id, routine.id),
        sessions: sessionsInRoutine({ decisions: p.decisions, plansByTemplateId: p.plansByTemplateId }, id, routine.id, p.sessionsByTemplateId.get(id) ?? []),
        spots: [spot],
      })
    })
  }
  const all = [...lifts.values()]
  // "Bent Over Row", not "Bent Over Row (Barbell)" — unless two exercises would then share the name.
  for (const l of all) {
    const short = withoutEquipment(l.name)
    if (!all.some(o => o.templateId !== l.templateId && withoutEquipment(p.titleById.get(o.templateId) ?? o.name) === short)) l.name = short
  }
  const main = (l: Lift) => l.spots.some(s => s.place === 0)
  return [...all.filter(main), ...all.filter(l => !main(l))]
}

/** How often it was left out of its routines' last workouts, from its first one there on. A short session leaves
 *  exercises out on purpose, so it is not one of them. */
function leftOut(lift: Lift, sets: readonly ProgressSetRow[], today: string): { out: number; of: number } {
  const ids = new Set(lift.spots.map(s => s.routine.id))
  const workouts = new Map<string, { date: string; done: boolean }>()
  for (const s of judgedSets(sets)) {
    if (!s.routine_id || !ids.has(s.routine_id) || s.date > today || s.set_type === 'warmup') continue
    const w = workouts.get(s.workout_id) ?? { date: s.date, done: false }
    w.done ||= s.exercise_template_id === lift.templateId
    workouts.set(s.workout_id, w)
  }
  const inOrder = [...workouts.values()].sort((a, b) => a.date.localeCompare(b.date))
  const first = inOrder.findIndex(w => w.done)
  const last = first < 0 ? [] : inOrder.slice(first).slice(-LEFT_OUT_LAST)
  return { out: last.filter(w => !w.done).length, of: last.length }
}

interface Reading {
  arrow: Arrow | null
  /** Heavier (or less help) at the end than at the start; null without a load. */
  heavier: boolean | null
  /** The start against the end ("80 → 85 kg × 6"); null when they are the same. */
  moved: string | null
}

const best = (s: CanonicalExerciseSession, kind: ProgressMetricKind): CanonicalSet | null =>
  (kind === 'est1rm' && [...s.comparableWorkingSets].sort((a, b) => (est1RM(b.weightKg ?? 0, b.reps) ?? 0) - (est1RM(a.weightKg ?? 0, a.reps) ?? 0))[0]) || bestComparableSet(s, kind)

function movedText(from: CanonicalSet | null, to: CanonicalSet | null, kind: ProgressMetricKind): string | null {
  if (!from || !to) return null
  const a = formatSessionSets([from], kind), b = formatSessionSets([to], kind)
  if (a === b) return null
  const load = kind === 'est1rm' || kind === 'addedWeight'
  if (load && from.weightKg != null && to.weightKg != null && from.reps === to.reps) return `${formatKg(from.weightKg).replace(' kg', '')} → ${b}`
  if (load && from.weightKg === to.weightKg && to.weightKg != null) return `${a} → ${to.reps}`
  return `${a} → ${b}`
}

const repsMoved = (t: RepsTrend): string | null => {
  const from = t.earlier?.join('/'), to = t.latest.join('/')
  if (!from || from === to) return null
  return t.loadKg == null ? `${from} → ${to} reps` : `${formatKg(t.loadKg)} × ${from} → ${to}`
}

/** Up, flat or down over these sessions: the Main lifts card's own rule; a timed or distance move by the all-lifts
 *  summary's, once it has the arrow's sessions and days (S13). */
function readTrend(sessions: readonly CanonicalExerciseSession[], sets: readonly ProgressSetRow[], template: TemplateInfo, today: string): Reading {
  const kind = metricKindForExerciseType(template.type)
  const first = sessions[0], last = sessions[sessions.length - 1]
  if (!first || !last) return { arrow: null, heavier: null, moved: null }
  const ids = new Set(sessions.map(s => s.workoutId))
  const own = sets.filter(s => s.exercise_template_id === template.id && ids.has(s.workout_id))
  const load = isPositiveLoadChange(kind, bestComparableSet(first, kind)?.weightKg ?? null, bestComparableSet(last, kind)?.weightKg ?? null)
  const heavier = load === false && bestComparableSet(first, kind)?.weightKg === bestComparableSet(last, kind)?.weightKg ? null : load
  const base: Reading = { arrow: null, heavier, moved: movedText(best(first, kind), best(last, kind), kind) }
  if (kind === 'duration' || kind === 'distance') {
    const c = liftChange(exerciseSeries(own, template.id, kind), kind, { templateId: template.id, title: template.title })
    const enough = c.sessions >= ARROW_MIN_SESSIONS && dayDiff(first.date, last.date) >= ARROW_MIN_DAYS
    return { ...base, arrow: !enough ? null : c.status === 'improved' ? 'up' : c.status === 'declined' ? 'down' : c.status === 'flat' ? 'flat' : null }
  }
  const t = mainLiftTrend(own, template, today, Math.ceil(dayDiff(first.date, today) / 7) + 1)
  if (t?.kind === 'reps') return { ...base, arrow: t.arrow, moved: t.arrow ? repsMoved(t) : base.moved }
  if (!t) return base
  // The sessions the arrow compares: the better of the first two and of the last two.
  const series = exerciseSeries(own, template.id, 'est1rm')
  const better = (a: SessionValue | undefined, b: SessionValue | undefined) => sessions.find(s => s.workoutId === (a && b && a.value < b.value ? b : a ?? b)?.workoutId)
  const from = better(series[0], series[1]), to = better(series[series.length - 1], series[series.length - 2])
  return { ...base, arrow: t.arrow, moved: from && to ? movedText(best(from, kind), best(to, kind), kind) : null }
}

/** The engine moves it, or just did: whatever the arrow says, there is nothing to change. */
const MOVING: ReadonlySet<ExerciseProgressResult['currentAction']> = new Set(['READY_TO_INCREASE', 'ALMOST_READY', 'REPEAT_AT_TOP', 'NEW_WEIGHT'])

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function rowOf(lift: Lift, i: ReviewInput, template: TemplateInfo | undefined): ReviewRow {
  const row = (word: ReviewWord, why: string): ReviewRow => ({ key: lift.key, title: lift.title, word, why })
  const missed = leftOut(lift, i.history.sets, i.today)
  if (missed.of >= LEFT_OUT_MIN && missed.out >= missed.of * LEFT_OUT_SHARE) return row('drop', `Left out in ${missed.out} of the last ${missed.of} sessions`)

  const sessions = lift.sessions.filter(s => s.date >= i.window.from && s.date <= i.today)
  const r = lift.result, last = sessions[sessions.length - 1]
  if (!r || !template || !last) return row('early', 'Not logged in these weeks')
  // No arrow is "No clear change yet", never "flat" (S16).
  if (sessions.length < ARROW_MIN_SESSIONS || dayDiff(sessions[0].date, last.date) < ARROW_MIN_DAYS) return row('early', `No clear change yet: ${plural(sessions.length, 'session')}`)

  const kind = r.metricKind
  const now = formatSessionSets([bestComparableSet(last, kind) ?? last.comparableWorkingSets[0]].filter(Boolean), kind)
  const t = readTrend(sessions, i.history.sets, template, i.today)
  // The engine's call comes before the arrow, as on the rest of the page (its Check group, the easy week's stalled lifts):
  // a lift can be up over the block and stuck by now.
  const cycle = buildLoadCycles(buildRepresentativePoints(lift.sessions, kind)).pop()?.points ?? []
  if (r.currentAction === 'WATCH_FOR_REGRESSION') {
    const reps = (s: (typeof cycle)[number]) => formatSessionSets(s.sets, kind)
    const from = cycle.length > 1 ? reps(cycle[0]) : null, to = cycle.length > 1 ? reps(cycle[cycle.length - 1]) : null
    return row('change', from && to && from !== to ? `${from} → ${to.split(' × ').pop()}` : `${now}, fewer reps than before`)
  }
  if (r.currentAction === 'WATCH_FOR_PLATEAU') {
    if (i.losing) return row('keep', 'Holding while you lose weight')
    const weeks = Math.round(dayDiff(cycle[0]?.date ?? sessions[0].date, last.date) / 7)
    return row('change', `${now}, the same for ${plural(weeks, 'week')}`)
  }
  if (t.arrow === 'up') return row('keep', t.moved ?? now)
  if (MOVING.has(r.currentAction)) return row('keep', r.currentAction === 'NEW_WEIGHT' ? `Just up to ${now}` : `${now}, top of your range`)
  if (t.arrow === 'down') return row('change', t.moved ?? now)
  if (t.heavier) return row('keep', t.moved ?? now)
  if (r.trend.currentLoadProgress === 'ACCUMULATING') return row('keep', t.moved ?? `${now}, reps going up`)
  // No clear change is no "no progress" (S16), so it is no reason to change anything (S35).
  if (t.arrow === 'flat') return row('keep', i.losing ? 'Holding while you lose weight' : `${now}, no clear change yet`)
  return row('early', `No clear change yet: ${plural(cycle.length, 'session')} at ${now}`)
}

// ── One thing to change ─────────────────────────────────────────────────────

export interface Suggestion { change: ReviewChange; title: string; reason: string }

const THEN_CHECK = 'Try 4 weeks, then the app checks if it helped.'
const restOf = (v: RoutineExercise['rest_seconds']): number | null => { const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) && n > 0 ? n : null }

/** Both of its last two sessions there: one load, and the last set at least REP_DROP_SHARE short of the first. How many
 *  reps short, the last time; null when it is not so. */
function repsFall(lift: Lift, routineId: string): number | null {
  const two = lift.sessions.filter(s => s.routineId === routineId).slice(-2)
  if (two.length < 2 || two.some(s => s.loadStructure !== 'uniform_working_load' || s.comparableWorkingSets.length < 2)) return null
  if (two[0].comparableWorkingSets[0].weightKg !== two[1].comparableWorkingSets[0].weightKg) return null
  const short = two.map(({ comparableWorkingSets: s }) => {
    const from = s[0].reps ?? 0, to = s[s.length - 1].reps ?? 0
    return to > 0 && from - to >= from * REP_DROP_SHARE ? from - to : 0
  })
  return short.every(n => n > 0) ? short[1] : null
}

function suggest(lift: Lift, kind: ReviewChange['kind'], spot: Spot, from: number | null, to: number | null, reason: string): Suggestion {
  const change = { kind, exercise_template_id: lift.templateId, routine_id: spot.routine.id, exercise: lift.name, routine: routineName(spot.routine), from, to }
  return { change, title: changeTitle(change), reason }
}

/** One change for a lift that is stuck, by the ladder (S35): its rest, its place, its sets. Null: no step fits it. */
function ladder(lift: Lift, i: ReviewInput): Suggestion | null {
  const once = lift.spots.filter(s => !s.twice)

  for (const spot of once) {
    const rest = restOf(spot.exercise.rest_seconds)
    const short = rest != null && rest < REST_SECONDS ? repsFall(lift, spot.routine.id) : null
    if (rest != null && short != null) {
      return suggest(lift, 'rest', spot, rest, REST_SECONDS, `You rest ${formatSeconds(rest)}, and your last set has ${plural(short, 'rep')} fewer than the first. Rest 2 minutes or more: you keep more reps in later sets. ${THEN_CHECK}`)
    }
  }

  // Only a compound lift: a calf raise before the leg press would cost the big lift more than it gives.
  const movable = lift.spots.some(s => s.place < LATE_PLACE) || !isCompound(i.history.templates.find(t => t.id === lift.templateId)) ? undefined : once.find(s => s.exercise.supersets_id == null)
  if (movable) return suggest(lift, 'move', movable, movable.place, 0, `It is number ${movable.place + 1} in ${routineName(movable.routine)}. Do it first: you gain most strength on what comes first. ${THEN_CHECK}`)

  const tpl = buildTplById(i.history.templates), slug = tpl.get(lift.templateId)?.primary
  const muscle = slug && weeklyMuscleSets(i.history.sets, i.history.templates, i.today, i.restrictions).find(m => m.slug === slug)
  if (once[0] && muscle && !muscle.restriction && wholeSets(muscle.average) < VOLUME_TARGET.min) {
    const spot = once[0]
    const last = lift.sessions.filter(s => s.routineId === spot.routine.id).pop()
    const there = last ? aggregateVolume(volumeRowsFromSets(i.history.sets.filter(s => s.workout_id === last.workoutId), last.date, last.date), tpl).perSlug[slug]?.credited ?? 0 : 0
    const sets = (spot.exercise.sets ?? []).filter(s => s.type === 'normal' || s.type === 'failure').length
    if (there < SESSION_SETS_MAX) {
      return suggest(lift, 'set', spot, sets, sets + 1, `Add one set: this muscle gets ${plural(wholeSets(muscle.average), 'set')} a week, and ${VOLUME_TARGET.min} is the target. ${THEN_CHECK}`)
    }
  }
  return null
}

/** The ladder's last step (S35), only when the easy-week rule itself gives a sign beside the calendar (S31: two lifts
 *  stalled, or the workload review), never for one lift alone. */
function easyWeek(lift: Lift, i: ReviewInput): Suggestion | null {
  const { stalled, regression } = stalledAndDown(i.progress.decisions)
  const signs = easyWeekReasons({ weeksSinceEasy: null, stalled, regression, feeling: null, workloadReview: i.progress.workloadReview })
  if (signs.length === 0) return null
  return suggest(lift, 'easy', lift.spots[0], null, null, `${signs[0].charAt(0).toUpperCase()}${signs[0].slice(1)}. The same sessions for one week, with about half the sets: Short version on Today does that. In 4 weeks the app checks if it helped.`)
}

// ── The review ──────────────────────────────────────────────────────────────

export interface BlockReview {
  rows: ReviewRow[]
  suggestion: Suggestion | null
  /** Nothing to change yet (a lift is stuck but no step of the ladder fits, or it is too early for all of them):
   *  carry on, and look again in LOOK_AGAIN_DAYS. */
  carryOn: boolean
  /** Weekly sets per muscle in one sentence (S18's minimum of 4). */
  muscles: string | null
}

function musclesLine(i: ReviewInput): string | null {
  const all = weeklyMuscleSets(i.history.sets, i.history.templates, i.today, i.restrictions).filter(m => !m.restriction)
  const low = all.filter(m => wholeSets(m.average) < VOLUME_MIN_SETS), enough = all.length - low.length
  if (enough === 0) return null
  if (low.length === 0) return `All ${enough} muscles get enough sets.`
  const names = low.map((m, n) => (n === 0 ? m.label : m.label.toLowerCase()))
  const list = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
  return `${plural(enough, 'muscle')} ${enough === 1 ? 'gets' : 'get'} enough sets. ${list}: under the useful ${VOLUME_MIN_SETS} a week.`
}

export function buildReview(i: ReviewInput): BlockReview {
  const lifts = liftsOf(i.routines, i.progress), byId = new Map(i.history.templates.map(t => [t.id, t]))
  const rows = lifts.map(l => rowOf(l, i, byId.get(l.templateId)))
  const stuck = lifts.filter((_, n) => rows[n].word === 'change'), drop = lifts.findIndex((_, n) => rows[n].word === 'drop')
  // The first stuck lift that a step fits; then an easy week; then one that is often left out.
  let suggestion: Suggestion | null = null
  for (const lift of stuck) if ((suggestion = ladder(lift, i))) break
  if (!suggestion && stuck[0]) suggestion = easyWeek(stuck[0], i)
  if (!suggestion && drop >= 0) {
    const l = lifts[drop], at = l.spots[0].routine
    const c: ReviewChange = { kind: 'drop', exercise_template_id: l.templateId, routine_id: at.id, exercise: l.name, routine: routineName(at), from: null, to: null }
    suggestion = { change: c, title: changeTitle(c), reason: `${rows[drop].why}. If you don’t miss it, take it out of ${c.routine}.` }
  }
  return { rows, suggestion, carryOn: suggestion == null && (stuck.length > 0 || !rows.some(r => r.word === 'keep')), muscles: musclesLine(i) }
}

/** The row a closed review is stored as. A change is checked in 4 weeks (a dropped exercise has nothing to check);
 *  `lookAgain`: nothing to change yet, so the next look comes in 4 weeks too, not after a whole block. */
export function closedReview(i: { today: string; window: ReviewWindow; tally: Pick<WeeksTally, 'done' | 'planned'>; decision: StoredReview['decision']; change: ReviewChange | null; lookAgain?: boolean }) {
  const later = i.decision === 'accepted' ? i.change?.kind !== 'drop' : i.decision === 'none' && i.lookAgain === true
  return {
    from_date: i.window.from, to_date: i.window.to, sessions_done: i.tally.done, sessions_planned: i.tally.planned,
    decision: i.decision, change: i.change, check_on: later ? shiftDays(i.today, i.decision === 'accepted' ? CHECK_DAYS : LOOK_AGAIN_DAYS) : null,
  }
}

// ── Four weeks later ────────────────────────────────────────────────────────

/** A full week since that day (its own included) with half or fewer of the planned sets: an easy one (S32). */
function hadEasyWeek(day: string, sets: readonly ProgressSetRow[], today: string, plannedSets: number): boolean {
  const loads = sessionLoads(sets)
  for (let monday = mondayOf(day); shiftDays(monday, 6) < today; monday = shiftDays(monday, 7)) {
    const done = loads.filter(l => l.date >= monday && l.date <= shiftDays(monday, 6)).reduce((n, l) => n + l.sets, 0)
    if (done * 2 <= plannedSets) return true
  }
  return false
}

/** Did it help? The lift's last two sessions before the change against the ones since, by the Main lifts card's rule and
 *  noise band. Null while there are too few to tell. `plannedSets`: a planned week's working sets (plannedWeeklySets). */
export function lookBack(review: StoredReview, sessions: readonly CanonicalExerciseSession[], history: ReviewInput['history'], today: string, plannedSets: number | null = null): { sessions: number; check: ReviewCheck | null } {
  const c = review.change, template = history.templates.find(t => t.id === c?.exercise_template_id)
  if (!c || !template) return { sessions: 0, check: null }
  const own = sessions.filter(s => s.routineId === c.routine_id && s.date <= today && s.comparableWorkingSets.length > 0)
  const since = own.filter(s => s.date > review.day), before = own.filter(s => s.date <= review.day).slice(-2)
  if (c.kind === 'easy' && plannedSets != null && !hadEasyWeek(review.day, history.sets, today, plannedSets)) return { sessions: since.length, check: { outcome: 'not_done', words: null } }
  if (since.length < CHECK_MIN_SESSIONS || before.length === 0) return { sessions: since.length, check: null }
  const t = readTrend([...before, ...since], history.sets, template, today)
  const outcome: ReviewOutcome | null = t.arrow ? (t.arrow === 'up' ? 'helped' : t.arrow === 'down' ? 'worse' : 'no_difference')
    : t.heavier == null ? null : t.heavier ? 'helped' : 'worse'
  return { sessions: since.length, check: outcome && { outcome, words: t.moved } }
}

export const OUTCOME_WORDS: Record<ReviewOutcome, string> = { helped: 'It helped', no_difference: 'No clear difference', worse: 'It got worse', not_done: 'Not done' }

/** The routines in the program's order, as the weeks planned them (newest week first); one never planned goes last. */
export function inProgramOrder<T extends { id: string }>(routines: readonly T[], weeks: readonly Pick<TrainingWeek, 'monday' | 'sessions'>[]): T[] {
  const ids = [...weeks].reverse().flatMap(w => w.sessions.filter(s => s.date >= w.monday).map(s => s.routineId))
  const place = (r: T) => { const i = ids.indexOf(r.id); return i < 0 ? ids.length : i }
  return [...routines].sort((a, b) => place(a) - place(b))
}
