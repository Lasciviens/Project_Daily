// "Compared to usual" and the highlights at the top of a day's "What happened" (Diary v2; owner, 14.12.2026, the
// choices for What happened: "Compared to usual", "Highlights at top"). Fixed rules over each feature's own reads —
// Health's nights and daily steps, Hevy's workouts, the job's day logs — never a model (AGENTS.md: "AI last") and never
// a number of its own: each value is the feature's, only the comparison is made here. A rule whose read hasn't
// answered says nothing (never a guess). Pure — scripts/verify-diary-timeline.cjs runs it.
//
// Every threshold below is the lead's decision (14.12.2026), not the owner's words.

import { addDaysIso, median } from '../health/healthWindowStats'
import { mondayOfIso } from '../health/healthTrendStats'
import { workLogOf } from '../items/workLog'
import { minutesText } from './happenedTimeline'
import { num } from '../../shared/utils/number'

/** What the comparisons read besides the day itself; each null/undefined until its read answered. */
export interface DiaryHistory {
  /** Health's merged nights (wake-day keys) of the weeks before `day` and its month (useSleepData). */
  nights?: readonly { date: string; total: number }[] | null
  /** Health's daily steps of `day`'s month and week (useHealthDaily('step_count')). */
  steps?: readonly { date: string; value: number }[] | null
  /** Hevy's workouts of the weeks before `day` (useHevyWorkoutsRange): their routine and minutes. */
  workouts?: readonly { id: string; title: string; routine_id?: string | null; start_time: string | null; minutes: number | null; is_short?: boolean }[] | null
  /** Repeat days' tasks of the weeks before `day` (Tasks' month reads): the job's are its logged days. */
  workDays?: readonly { schedule_block_id?: string | null; occurrence_date?: string | null; status?: string | null; details?: unknown }[] | null
}

/** The rules' numbers. Sleep: the usual night is the median of the 28 nights before, from 7 nights; said from a
 *  30-minute difference. Steps: against the other finished days of the week (from 3) or month (from 10). Work: the
 *  usual In and Out are the medians of the job's logged days in the 6 weeks before, from 5; said from 20 minutes. A
 *  workout: the median of the same routine's sessions in the 8 weeks before, from 3; said from 10 minutes and 20 %. */
export const COMPARE = {
  sleepDays: 28, sleepMinNights: 7, sleepMinDiffMin: 30,
  stepsMinWeekDays: 3, stepsMinMonthDays: 10,
  workDays: 42, workMinDays: 5, workMinDiffMin: 20,
  workoutDays: 56, workoutMinSessions: 3, workoutMinDiffMin: 10, workoutMinDiffShare: 0.2,
  /** A work day this long (in → out) or this much over its usual length is a highlight. */
  longWorkMin: 9 * 60, longWorkOverUsualMin: 60,
  /** "Longest this month" needs this many other nights of the month. */
  monthMinNights: 7,
  /** A book counts as started on a day only when the reading read reaches this far before it. */
  startedBookLookbackDays: 30,
} as const

const diffWords = (diff: number, more: string, less: string) => `${minutesText(Math.abs(diff))} ${diff > 0 ? more : less} than usual`

/** The night's length against the usual one: "40 min less than usual", "1h 10m more than usual"; null when it is near
 *  the usual (under 30 min), or too few nights are known. A night is finished when filed, so today's counts too. */
export function sleepVsUsual(nights: DiaryHistory['nights'], day: string, totalHours: number): string | null {
  if (!nights) return null
  const from = addDaysIso(day, -COMPARE.sleepDays)
  const before = nights.filter(n => n.date >= from && n.date < day && n.total > 0).map(n => n.total * 60)
  if (before.length < COMPARE.sleepMinNights) return null
  const diff = Math.round(totalHours * 60 - median(before)!)
  return Math.abs(diff) >= COMPARE.sleepMinDiffMin ? diffWords(diff, 'more', 'less') : null
}

/** The other finished days with steps: never today (its count is still running) and never `day` itself. */
const otherStepDays = (steps: NonNullable<DiaryHistory['steps']>, day: string, today: string, from: string, to: string) =>
  steps.filter(s => s.date >= from && s.date <= to && s.date !== day && s.date < today && s.value > 0)

const monthEnd = (day: string) => addDaysIso(`${day.slice(0, 7)}-01`, 40).slice(0, 7) + '-01'

/** The day's steps against its month and week — "most this month", else "most this week" or "fewest this week";
 *  never for today's running count. */
export function stepsVsUsual(steps: DiaryHistory['steps'], day: string, today: string, value: number | null): { text: string; monthBest: boolean } | null {
  if (!steps || value == null || value <= 0 || day >= today) return null
  const month = otherStepDays(steps, day, today, `${day.slice(0, 7)}-01`, addDaysIso(monthEnd(day), -1))
  if (month.length >= COMPARE.stepsMinMonthDays && month.every(s => value > s.value)) return { text: 'most this month', monthBest: true }
  const monday = mondayOfIso(day)
  const week = otherStepDays(steps, day, today, monday, addDaysIso(monday, 6))
  if (week.length < COMPARE.stepsMinWeekDays) return null
  if (week.every(s => value > s.value)) return { text: 'most this week', monthBest: false }
  if (week.every(s => value < s.value)) return { text: 'fewest this week', monthBest: false }
  return null
}

const clockMin = (t: string | undefined) => (t && /^\d{2}:\d{2}$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)

/** The job's usual In, Out and length (medians of its logged days in the weeks before `day`); null with too few. */
export function usualWorkDay(history: DiaryHistory['workDays'], planId: string, day: string): { in: number; out: number; length: number } | null {
  if (!history) return null
  const from = addDaysIso(day, -COMPARE.workDays)
  const days: { in: number; out: number }[] = []
  const seen = new Set<string>()
  for (const t of history) {
    if (t.schedule_block_id !== planId || !t.occurrence_date || t.occurrence_date < from || t.occurrence_date >= day || seen.has(t.occurrence_date)) continue
    const log = workLogOf(t.details)
    const a = clockMin(log?.in), b = clockMin(log?.out)
    if (log?.where === 'leave' || a == null || b == null || b <= a) continue
    seen.add(t.occurrence_date)
    days.push({ in: a, out: b })
  }
  if (days.length < COMPARE.workMinDays) return null
  return { in: median(days.map(d => d.in))!, out: median(days.map(d => d.out))!, length: median(days.map(d => d.out - d.in))! }
}

/** The work day's In and Out against the usual: "in 40 min later, out 25 min earlier than usual"; only with both
 *  logged (a day still running says nothing), only the parts 20 minutes or more off. */
export function workVsUsual(usual: ReturnType<typeof usualWorkDay>, log: { in?: string; out?: string } | null): string | null {
  const a = clockMin(log?.in), b = clockMin(log?.out)
  if (!usual || a == null || b == null || b <= a) return null
  const part = (word: string, diff: number) => (Math.abs(diff) >= COMPARE.workMinDiffMin ? `${word} ${minutesText(Math.abs(Math.round(diff)))} ${diff > 0 ? 'later' : 'earlier'}` : '')
  const parts = [part('in', a - usual.in), part('out', b - usual.out)].filter(Boolean)
  return parts.length ? `${parts.join(', ')} than usual` : null
}

/** A Hevy workout's length against its routine's usual (the same routine, else the same title with no routine):
 *  "12 min longer than usual"; null when near it (under 10 min or 20 %) or with too few sessions. A short version (249) is
 *  short on purpose: it is never compared, and never part of what is usual. */
export function workoutVsUsual(history: DiaryHistory['workouts'], w: { id: string; title: string; routine_id?: string | null; minutes: number | null; is_short?: boolean }, day: string): string | null {
  if (!history || !w.minutes || w.is_short) return null
  const from = addDaysIso(day, -COMPARE.workoutDays)
  const same = (o: NonNullable<DiaryHistory['workouts']>[number]) => (w.routine_id ? o.routine_id === w.routine_id : !o.routine_id && o.title.trim() === w.title.trim())
  const before = history.filter(o => o.id !== w.id && !o.is_short && o.minutes && o.start_time && same(o) && localDay(o.start_time) >= from && localDay(o.start_time) < day).map(o => o.minutes!)
  if (before.length < COMPARE.workoutMinSessions) return null
  const usual = median(before)!
  const diff = Math.round(w.minutes - usual)
  if (Math.abs(diff) < COMPARE.workoutMinDiffMin || Math.abs(diff) < usual * COMPARE.workoutMinDiffShare) return null
  return diffWords(diff, 'longer', 'shorter')
}

const pad = (n: number) => String(n).padStart(2, '0')
/** The device's day of an instant. */
function localDay(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// ── Highlights ────────────────────────────────────────────────────────────────────────────────────────────────────

export type HighlightKind = 'steps-best' | 'sleep-longest' | 'missed-workout' | 'work-long' | 'started'

/** One line at the top: its kind's emoji (said aloud by `label`) and its words. */
export interface DayHighlight {
  key:   string
  kind:  HighlightKind
  emoji: string
  /** What the emoji says. */
  label: string
  text:  string
}

/** The order they are listed in — the lead's decision, 14.12.2026: a best of the month first (rare and the owner's
 *  own doing), then a planned workout missed (what needs a look), a long work day, and a first time; at most 4. */
export const HIGHLIGHT_RANK: readonly HighlightKind[] = ['steps-best', 'sleep-longest', 'missed-workout', 'work-long', 'started']
export const MAX_HIGHLIGHTS = 4

/** What the highlights read, each already the feature's own value (diaryTimeline derives them from the day's input). */
export interface HighlightFacts {
  day: string
  today: string
  /** The night filed under `day` (hours asleep), or null. */
  sleepHours: number | null
  /** The day's steps (Health's), or null. */
  steps: number | null
  /** The job's day with both times logged (in → out), or null. */
  work: { planId: string; in: string; out: string } | null
  /** Planned training sessions of the day that closed as missed (their titles). */
  missedTraining: readonly string[]
  /** Books whose first page turn in the reading read is on `day` (only when the read reaches a month before it). */
  startedBooks: readonly { title: string }[]
  /** Shows whose S1E1 was watched on `day`. */
  startedShows: readonly { title: string }[]
  history: DiaryHistory
}

const NB = ' '
const count = (n: number) => num(Math.round(n))

/** The day's highlights, ranked and capped at 4. */
export function dayHighlights(f: HighlightFacts): DayHighlight[] {
  const out: DayHighlight[] = []
  const add = (h: DayHighlight) => out.push(h)
  const steps = stepsVsUsual(f.history.steps, f.day, f.today, f.steps)
  if (steps?.monthBest && f.steps != null) add({ key: 'steps-best', kind: 'steps-best', emoji: '🏆', label: 'Best', text: `Most steps this month · ${count(f.steps)}${NB}steps` })
  if (f.sleepHours != null && f.sleepHours > 0 && f.history.nights) {
    const month = f.day.slice(0, 7)
    const others = f.history.nights.filter(n => n.date.slice(0, 7) === month && n.date !== f.day && n.date <= f.today && n.total > 0)
    if (others.length >= COMPARE.monthMinNights && others.every(n => f.sleepHours! > n.total)) {
      add({ key: 'sleep-longest', kind: 'sleep-longest', emoji: '😴', label: 'Sleep', text: `Longest sleep this month · ${minutesText(f.sleepHours * 60)}` })
    }
  }
  f.missedTraining.forEach((title, i) => add({ key: `missed-workout:${i}`, kind: 'missed-workout', emoji: '✖️', label: 'Not done', text: `Missed workout · ${title}` }))
  if (f.work) {
    const a = clockMin(f.work.in), b = clockMin(f.work.out)
    if (a != null && b != null && b > a) {
      const length = b - a
      const usual = usualWorkDay(f.history.workDays, f.work.planId, f.day)
      if (length >= COMPARE.longWorkMin || (usual && length - usual.length >= COMPARE.longWorkOverUsualMin)) {
        add({ key: 'work-long', kind: 'work-long', emoji: '💼', label: 'Work', text: `Long work day · ${minutesText(length)}` })
      }
    }
  }
  f.startedBooks.forEach((b, i) => add({ key: `started:book:${i}`, kind: 'started', emoji: '📖', label: 'First time', text: `Started ${b.title}` }))
  f.startedShows.forEach((s, i) => add({ key: `started:show:${i}`, kind: 'started', emoji: '📺', label: 'First time', text: `Started ${s.title}` }))
  return out
    .map((h, i) => ({ h, i }))
    .sort((a, b) => HIGHLIGHT_RANK.indexOf(a.h.kind) - HIGHLIGHT_RANK.indexOf(b.h.kind) || a.i - b.i)
    .slice(0, MAX_HIGHLIGHTS)
    .map(x => x.h)
}
