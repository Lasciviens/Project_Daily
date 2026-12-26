// Pure logic for the Results tab's "Training Analysis" panel — a written,
// deterministic answer to "what am I doing well/poorly, what could I do
// better", added from a sports-scientist agent review (2026-09-01).
//
// DELIBERATELY RULE-BASED, NOT AN LLM CALL — the agent's explicit call: this
// is a standing analytical view the user re-opens repeatedly and reads as the
// app's canonical verdict on their own log, unlike PT Coach (a dated,
// one-shot, snapshot-archived opinion). Two loads of the same data must never
// produce two different verdicts, an LLM will occasionally launder a
// heuristic threshold into a "scientific minimum," and a second AI narrator
// risks contradicting PT Coach's own. Every `Finding` below carries an exact
// number traceable to the user's own log — never a generic "athletes should"
// answer — and a `tier` so the UI never lets a heuristic read as a
// measurement. Kept import-free of runtime deps (only type-only imports),
// same convention as progressAggregate.ts, so it's testable via sucrase.
import { resultKey } from './exercisePlans'
import { lastCompleteWeek, shiftWeek } from './progressAggregate'
import type {
  ConsistencyWeek, WeeklyVolumePoint, RepBucketCount, RelativeStrengthPoint,
} from './progressAggregate'
import { VOLUME_HIGH_MAX, VOLUME_MIN_SETS, volumeBandOf } from './plan/volumeBands'
import type { ExerciseProgressResult } from './progress-engine/types'
import { formatDate } from '../../shared/utils/dateFormat'
import { num } from '../../shared/utils/number'

export { lastCompleteWeek }

export type FindingTier = 'measured' | 'evidence' | 'heuristic'

/** A caveat shared by a whole family of findings — printed ONCE under the
 *  group, never repeated inside every sentence (a 250-character disclaimer
 *  on every muscle finding turned the panel into a wall of repeated text). */
export type FindingClause = 'consistency' | 'volume' | 'muscle' | 'repRange'
export const FINDING_CLAUSES: Record<FindingClause, string> = {
  consistency: 'Only logged workouts count — a session you did but didn\'t log looks the same as one you skipped.',
  volume: 'Tonnage is a training input, not a stimulus or an outcome: 100 kg × 5 and 50 kg × 10 count the same, and it moves whenever your exercise mix changes.',
  muscle: 'The weekly ranges (under 4 below minimum · 4–9 low, still works · 10–20 target · 21–30 high · over 30 very high) come from a large dose-response meta-regression (Pelland 2025): more weekly sets, more growth, with diminishing returns is well supported; the exact edges less so. None of them is an error.',
  repRange: 'Muscle growth is roughly equivalent across about 5–30 reps when sets are taken close to failure (Schoenfeld 2017; Morton 2016), so no rep bucket is wrong on its own. This log has no effort data, so it can\'t tell how close to failure your sets were.',
}

export interface Finding {
  id: string
  tier: FindingTier
  /** true = good news, false = a gap/regression, null = purely informational. */
  positive: boolean | null
  text: string
  clause?: FindingClause
}

const TIER_ORDER: Record<FindingTier, number> = { measured: 0, evidence: 1, heuristic: 2 }

/** Stable render order: measured facts first, then evidence-backed
 *  interpretation, then heuristic-threshold findings last — so the reader
 *  sees "what happened" before "what a convention says about it". */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier])
}

// ── Grouping by actionability ────────────────────────────────────────────────
// A second sports-scientist review (2026-09-01) flagged the flat tier-sorted
// list as optimising for the wrong axis — a reader wants "what should I do",
// not "how was this derived" — and a follow-up research pass found real
// precedent for actionability-first grouping (WHOOP's Weekly Performance
// Assessment buckets a week into "met goals" vs "opportunities to improve").
// The tier stays, but as a per-item pill rather than the primary sort key.
//
// One documented simplification: the underlying `positive` field is
// three-valued (true/false/null-as-neutral-fact), but real precedent groups
// in TWO actionable buckets, not three — so neutral facts (a flat trend, an
// very-high-volume note that explicitly says "nothing to fix if you're recovering
// fine") are folded into "What to look at" alongside genuine regressions,
// rather than getting their own ignored-in-practice third bucket. The one
// group that DOES get pulled out on its own is "Can't assess yet" — an
// explicit NEVER_HIDES payoff a flat list buries mid-scroll.
export type FindingGroup = 'working' | 'attention' | 'unassessable'
const UNASSESSABLE_IDS = new Set(['relative-strength-null', 'exercise-no-program'])

function findingGroup(f: Finding): FindingGroup {
  if (UNASSESSABLE_IDS.has(f.id)) return 'unassessable'
  return f.positive === true ? 'working' : 'attention'
}

/** The distinct shared caveats a list of findings needs, in first-seen order. */
export function clausesFor(findings: readonly Finding[]): FindingClause[] {
  const out: FindingClause[] = []
  for (const f of findings) if (f.clause && !out.includes(f.clause)) out.push(f.clause)
  return out
}

export function groupFindings(findings: Finding[]): Record<FindingGroup, Finding[]> {
  const out: Record<FindingGroup, Finding[]> = { working: [], attention: [], unassessable: [] }
  for (const f of sortFindings(findings)) out[findingGroup(f)].push(f)
  return out
}

function pct(n: number): string {
  return `${n >= 0 ? '+' : ''}${Math.round(n * 100)}%`
}

// ── A. Consistency / adherence ──────────────────────────────────────────────

// `targetPerWeek` (athlete_profile.training_days_per_week) is what "strong"
// is actually measured against — a real bug, fixed: this used to hardcode
// `median8 >= 2` regardless of the athlete's own stored target, so a 4-day
// program and a 2-day program both needed the same fixed median to read as
// "strong", and the chart (TrainingConsistencyCalendar) already read the
// real target while this text engine silently didn't, so the two visibly
// disagreed. "Strong" allows missing ONE session a week for a target of 3+
// (a median of 2 against a 4-day target used to read "strong" — half the
// target); a 1–2 day target has to be met in full. Falls back to a fixed
// median of 2 when no target is stored yet.
//
// `weeksAll` should be dense up to the last complete week
// (computeConsistencyByWeek(sets, lastCompleteWeek(today))) so a recent
// break shows up as zero weeks instead of vanishing.
export function computeConsistencyFindings(weeksAll: ConsistencyWeek[], anchorDate: string, targetPerWeek?: number | null): Finding[] {
  const last = lastCompleteWeek(anchorDate)
  const complete = weeksAll.filter(w => w.weekStart <= last)
  const out: Finding[] = []
  if (complete.length === 0) return out

  const last8 = complete.slice(-8)
  const trainedWeeks8 = last8.filter(w => w.sessionCount >= 1).length
  const median8 = median(last8.map(w => w.sessionCount))
  const strongBar = targetPerWeek && targetPerWeek > 0 ? (targetPerWeek >= 3 ? targetPerWeek - 1 : targetPerWeek) : 2
  if (last8.length >= 6 && trainedWeeks8 >= last8.length - 1 && median8 >= strongBar) {
    out.push({
      id: 'consistency-strong', tier: 'measured', positive: true,
      text: `You trained in ${trainedWeeks8} of the last ${last8.length} weeks, median ${median8} session${median8 === 1 ? '' : 's'} per week${targetPerWeek ? ` against your target of ${targetPerWeek}` : ''}. This is the most reliable number on this page — a straight count of logged workouts, with no interpretation on top.`,
      clause: 'consistency',
    })
  }

  const gapWeeks = complete.slice(-12).filter(w => w.sessionCount === 0)
  if (gapWeeks.length >= 3) {
    out.push({
      id: 'consistency-gaps', tier: 'measured', positive: false,
      text: `${gapWeeks.length} of your last ${Math.min(12, complete.length)} complete weeks had no logged session (week${gapWeeks.length === 1 ? '' : 's'} of ${gapWeeks.map(w => fmtWeekLabel(w.weekStart)).join(', ')}). Every trend on this page is computed across those gaps, so lines will look flatter than your actual training did.`,
      clause: 'consistency',
    })
  }

  const prev8 = complete.slice(-12, -4)
  const recent4 = complete.slice(-4)
  if (recent4.length === 4 && prev8.length >= 6) {
    const prevMean = mean(prev8.map(w => w.sessionCount))
    const recentMean = mean(recent4.map(w => w.sessionCount))
    if (prevMean >= 1.5 && recentMean < prevMean * 0.6) {
      out.push({
        id: 'consistency-dropped', tier: 'measured', positive: false,
        text: `Your session frequency fell from ${round1(prevMean)}/week (the ${prev8.length} weeks before that) to ${round1(recentMean)}/week over the last 4 weeks — about a ${Math.round((1 - recentMean / prevMean) * 100)}% drop. Frequency itself changes little at matched weekly volume, so this only matters if your total weekly sets fell with it — see the muscle findings below.`,
      })
    }
  }

  return out
}

// ── B. Volume trend (tonnage) ───────────────────────────────────────────────

function rollingAvgEndingAt(tonnageByWeek: Map<string, number>, endWeek: string, windowWeeks: number): number {
  let sum = 0
  for (let i = 0; i < windowWeeks; i++) sum += tonnageByWeek.get(shiftWeek(endWeek, -i)) ?? 0
  return sum / windowWeeks
}

export function computeVolumeFindings(weekly: WeeklyVolumePoint[], anchorDate: string): Finding[] {
  const last = lastCompleteWeek(anchorDate)
  const byWeek = new Map(weekly.map(w => [w.weekStart, w.tonnageKg]))
  const earliest = weekly[0]?.weekStart
  if (!earliest || earliest > shiftWeek(last, -11)) return [] // not enough history for an 8-week-back comparison

  const now = rollingAvgEndingAt(byWeek, last, 4)
  const then = rollingAvgEndingAt(byWeek, shiftWeek(last, -8), 4)
  if (now === 0 && then === 0) return []

  if (then > 0 && now >= then * 1.15) {
    return [{
      id: 'volume-up', tier: 'measured', positive: true,
      text: `Your 4-week rolling tonnage is up ${pct(now / then - 1)} versus 8 weeks ago (${fmtKg(then)} → ${fmtKg(now)} per week). A rise this size is consistent with doing more work — it isn't by itself evidence you got stronger. Cross-check the per-exercise findings below.`,
      clause: 'volume',
    }]
  }
  if (then > 0 && now <= then * 0.85) {
    return [{
      id: 'volume-down', tier: 'measured', positive: null,
      text: `Your 4-week rolling tonnage is down ${pct(now / then - 1)} versus 8 weeks ago (${fmtKg(then)} → ${fmtKg(now)} per week). A decline isn't automatically bad — a deload, a shift toward machines/isolation work, or a rep-range change all lower tonnage without lowering stimulus.`,
      clause: 'volume',
    }]
  }
  if (then > 0 && Math.abs(now / then - 1) < 0.1) {
    return [{
      id: 'volume-flat', tier: 'measured', positive: null,
      text: `Your 4-week rolling tonnage has stayed within ${pct(Math.abs(now / then - 1))} for 8 weeks (${fmtKg(then)} → ${fmtKg(now)} per week). Flat isn't a failure state — progression can happen inside a flat tonnage number (closer to failure, better range of motion, slower tempo), none of which this data records.`,
      clause: 'volume',
    }]
  }
  return []
}

// ── C. Weekly sets per muscle in S18's ranges (plan/volumeBands.ts) ───────────────────────────────────

export interface MuscleFindingInput {
  slug: string; label: string; weekly: { weekStart: string; sets: number }[]
  /** From muscleMap.ts's `limitedSlugsFromLimitations` — an active
   *  restriction on this muscle. When set, a "you're under-dosing this"
   *  finding is REFRAMED to acknowledge it rather than silently issuing
   *  advice that contradicts a restriction the app already stores
   *  (sports-scientist review, 2026-09-01) — never suppressed outright,
   *  per NEVER_HIDES: a deliberately low number is still a real number. */
  restriction?: 'avoid' | 'limit'
}

export function computeMuscleFindings(inputs: MuscleFindingInput[], anchorDate: string): Finding[] {
  const last = lastCompleteWeek(anchorDate)
  const out: Finding[] = []
  for (const { label, weekly, restriction } of inputs) {
    const byWeek = new Map(weekly.map(w => [w.weekStart, w.sets]))
    const last8 = Array.from({ length: 8 }, (_, i) => byWeek.get(shiftWeek(last, -i)) ?? 0)
    const meanSets = mean(last8)
    const restrictionClause = restriction
      ? ` You have an active ${restriction} restriction that reaches this muscle — this may be exactly why, and if so there's nothing to act on here.`
      : ''

    if (last8.every(v => v === 0)) {
      out.push({ id: `muscle-zero-${label}`, tier: 'measured', positive: false, text: `${label} received zero credited working sets in the last 8 weeks. No threshold is involved in that observation — you haven't trained it.${restriction ? restrictionClause : ' If that\'s deliberate, ignore this.'}` })
      continue
    }
    const below = (v: number) => volumeBandOf(v).idx <= 1
    const underCount = last8.filter(below).length
    if (underCount >= 6 && below(meanSets)) {
      out.push({ id: `muscle-under-${label}`, tier: 'evidence', positive: false, clause: 'muscle', text: `${label} averaged ${round1(meanSets)} sets/week over the last 8 weeks and was below the minimum of ${VOLUME_MIN_SETS} in ${underCount} of those weeks. Under ${VOLUME_MIN_SETS} hard sets a week is below the smallest dose that reliably builds muscle.${restrictionClause}` })
    }
    const overCount = last8.filter(v => v > VOLUME_HIGH_MAX).length
    if (overCount >= 4) {
      out.push({ id: `muscle-over-${label}`, tier: 'evidence', positive: null, clause: 'muscle', text: `${label} was over ${VOLUME_HIGH_MAX} sets/week in ${overCount} of the last 8 weeks (peak ${Math.max(...last8)}) — very high: little extra is expected from more sets. Not an error; if you're recovering and still progressing, there's nothing to fix here.` })
    }
  }
  return out
}

// ── D. Rep-range distribution ───────────────────────────────────────────────

export function computeRepRangeFindings(buckets: RepBucketCount[]): Finding[] {
  const total = buckets.reduce((a, b) => a + b.count, 0)
  if (total < 50) return []
  const out: Finding[] = []

  const top = [...buckets].sort((a, b) => b.count - a.count)[0]
  if (top && top.count / total >= 0.7) {
    out.push({ id: 'rep-range-concentration', tier: 'evidence', positive: null, clause: 'repRange', text: `${Math.round((top.count / total) * 100)}% of your ${total} working sets in the last 90 days sat in ${top.label} (${top.count} sets). Strength gains do specifically favour heavier loads even where hypertrophy doesn't — a log with almost nothing under 6 reps is optimised for size over maximal strength.` })
  }

  const heavy = buckets.find(b => b.key === '1-5')
  if (heavy && heavy.count === 0 && total >= 100) {
    out.push({ id: 'rep-range-no-heavy', tier: 'evidence', positive: false, clause: 'repRange', text: `You logged zero working sets in the 1–5 rep range across ${total} sets in 90 days. That's fine for hypertrophy, but strength adaptations are load-specific and favour heavy work even when hypertrophy is equivalent. If maximal strength is a goal, this is the clearest actionable gap on this page.` })
  }

  return out
}

// ── E. Relative strength (bodyweight-adjusted) ──────────────────────────────
export interface RelativeStrengthFindingInput { title: string; points: RelativeStrengthPoint[] }

function daysSpan(a: string, b: string): number {
  return Math.abs(new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86_400_000
}

export function computeRelativeStrengthFindings(inputs: RelativeStrengthFindingInput[], bodyweightAnchorCount: number): Finding[] {
  if (bodyweightAnchorCount < 3) {
    return [{ id: 'relative-strength-null', tier: 'measured', positive: null, text: `Bodyweight-adjusted strength can't be computed yet — only ${bodyweightAnchorCount} weigh-in${bodyweightAnchorCount === 1 ? '' : 's'} logged. This app deliberately won't carry a weight forward indefinitely to fill the gap, since that would flatten the denominator across a cut and make the ratio lie. Log bodyweight roughly weekly and this becomes readable.` }]
  }

  const out: Finding[] = []
  for (const { title, points } of inputs) {
    if (points.length < 6 || daysSpan(points[0].date, points[points.length - 1].date) < 56) continue
    const r0 = mean(points.slice(0, 3).map(p => p.ratio))
    const r1 = mean(points.slice(-3).map(p => p.ratio))
    const s0 = mean(points.slice(0, 3).map(p => p.est1rmValue))
    const s1 = mean(points.slice(-3).map(p => p.est1rmValue))
    const b0 = mean(points.slice(0, 3).map(p => p.bodyweightKg))
    const b1 = mean(points.slice(-3).map(p => p.bodyweightKg))

    if (r1 >= r0 * 1.05 && s1 >= s0 * 1.03) {
      out.push({ id: `rel-strength-gain-${title}`, tier: 'measured', positive: true, text: `${title}: strength-per-bodyweight rose ${pct(r1 / r0 - 1)} over ${points.length} sessions, and the absolute estimate rose too (${round1(s0)} kg → ${round1(s1)} kg) while bodyweight stayed near-flat (${round1(b0)} → ${round1(b1)} kg). Both the numerator and denominator agree, which is when this ratio is worth reading. Estimated 1RMs are estimates — read the direction, not the exact kilos.` })
    } else if (r1 >= r0 * 1.05 && s1 <= s0 * 1.01 && b1 <= b0 * 0.98) {
      out.push({ id: `rel-strength-bw-${title}`, tier: 'measured', positive: null, text: `${title}: the bodyweight-adjusted number improved ${pct(r1 / r0 - 1)}, but the estimated 1RM barely moved (${round1(s0)} kg → ${round1(s1)} kg) — bodyweight fell from ${round1(b0)} to ${round1(b1)} kg. The ratio improved because the denominator shrank, not because you got stronger. Holding absolute strength through a bodyweight drop is a real result — it just isn't the same result as getting stronger.` })
    } else if (r1 <= r0 * 0.95 && s1 <= s0 * 0.97) {
      out.push({ id: `rel-strength-down-${title}`, tier: 'measured', positive: false, text: `${title}: strength-per-bodyweight fell ${pct(r1 / r0 - 1)} over ${points.length} sessions (estimated 1RM ${round1(s0)} kg → ${round1(s1)} kg). Estimated 1RM is derived, not tested — a move this size is close to the formula's own error band, so read it cautiously.` })
    }
  }
  return out
}

// ── F. Per-exercise trend — straight from the progress engine ───────────────
// ONE per-exercise verdict source: these findings read the engine's own
// ExerciseProgressResult (current-program scoped, least-squares trend, the
// same numbers the decision table shows), so Training Analysis can never say
// "flat" about a lift the table calls "Ready to increase". The old
// first-3-vs-last-3 comparison over all history, gated on the retired
// rep-range check, is gone.
export interface ExerciseTrendFindingInput { title: string; result: ExerciseProgressResult }

export function computeExerciseTrendFindings(inputs: readonly ExerciseTrendFindingInput[], hasCurrentProgram: boolean): Finding[] {
  if (!hasCurrentProgram) {
    return [{ id: 'exercise-no-program', tier: 'measured', positive: null, text: 'Per-exercise trends need your current program — pick it on the Plan tab and each lift in it gets a read here.' }]
  }
  const out: Finding[] = []
  for (const { title, result } of inputs) {
    const { trend } = result
    if (trend.recentProgressTrend === 'INSUFFICIENT_HISTORY' || result.evidence.progress === 'limited') continue
    const basis = `over your last ${trend.recentWindowSessions} comparable sessions (${trend.recentPositiveSignals} step${trend.recentPositiveSignals === 1 ? '' : 's'} forward, ${trend.recentNegativeSignals} back)`
    if (trend.recentProgressTrend === 'PROGRESSING') {
      out.push({ id: `exercise-progressing-${resultKey(result)}`, tier: 'measured', positive: true, text: `${title} is progressing ${basis}.` })
    } else if (trend.recentProgressTrend === 'REGRESSION_RISK') {
      out.push({ id: `exercise-regressing-${resultKey(result)}`, tier: 'measured', positive: false, text: `${title} has slipped back ${basis}. Check grip, tempo, equipment, sleep and recovery before reading it as lost strength — none of them is recorded.` })
    } else if (trend.currentLoadProgress === 'POSSIBLE_PLATEAU') {
      out.push({ id: `exercise-plateau-${resultKey(result)}`, tier: 'measured', positive: null, text: `${title} has been flat for ${trend.currentLoadCycleSessions} sessions at the same load. Flat is normal and not a problem by itself — see its row in the table for the next target.` })
    }
  }
  return out
}

// ── helpers ──────────────────────────────────────────────────────────────────
function mean(nums: number[]): number {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0
}
function median(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
function round1(n: number): number {
  return Math.round(n * 10) / 10
}
function fmtKg(n: number): string {
  return `${num(Math.round(n))} kg`
}
function fmtWeekLabel(dateStr: string): string {
  return formatDate(dateStr)
}
