// What happened on one day, for Personal → Diary (owner, 29.10.2026: "what
// where with whom and when I have eaten, watched, played, trained, planned,
// done tasks… Like a diary"; 11.12.2026: "Also add more auto things I have done
// that day on diary. Like a auto diary about what i did how was my day my
// health... when i woke up when i slept when i was at work(if)"). Pure: every
// row comes from a feature's own data, read as that feature reads it — nothing
// here is stored or counted again (scripts/verify-diary-timeline.cjs).

import { litres, mealsBySlot } from '../daily/foodGlance'
import { eatenTotals, splitTitleQty, type MacroAmounts } from '../recipes/foodIngredients'
import { MEAL_USUAL_TIME, eatenTimeLabel } from '../recipes/components/foodLogUtils'
import { CARDIO_EMOJI, EPISODE_EMOJI, FILM_EMOJI, MONTH_KIND, episodeCode, moneyByDay, moneyText } from '../daily/monthLines'
import { moneyAmountWords, moneyName, type HappenedMoney } from '../daily/monthHappened'
import { addDaysIso, occursOn, type RepeatRule } from '../daily/recurrence'
import { extractSleepSessions, formatSleepHours, manualNightKeys, sleepNightKey } from '../health/healthAggregate'
import { nightEndingOn } from '../health/healthDateLabels'
import { nightBounds } from '../health/healthTrendStats'
import { isStrengthWorkout } from '../health/workoutKinds'
import { isTrainingSessionRow } from '../training/workoutHealthMatch'
import { workLogLine, workLogOf, WORK_WHERE_LABEL } from '../items/workLog'
import { spanDay, spanText, type ItemRefs } from '../items/itemRules'
import type { HealthMetric } from '../health/api/healthApi'
import type { Amount } from '../shop/ownModel'
import type { HappenedOpen } from './happenedOpen'
import type { DiaryCheckRow } from './diaryCheckTypes'
import { DAY_MINUTES, PART_START, partOfMinute, spanFrom, spanOfClock, type DayPart, type RowSpan } from './happenedTimeline'
import { dayHighlights, sleepVsUsual, stepsVsUsual, usualWorkDay, workVsUsual, workoutVsUsual, type DayHighlight, type DiaryHistory } from './dayCompare'

export type DiaryKind =
  | 'food' | 'training' | 'watched' | 'reading' | 'game' | 'task' | 'planned'
  | 'sleep' | 'health' | 'weight' | 'workout' | 'supplement' | 'work' | 'money' | 'closed'

/** Each kind's emoji and what it says (read aloud in its place) — the Month's emoji where the kind is the Month's
 *  (monthLines.MONTH_KIND), so the one row list (HappenedList) marks a thing the same way on both. */
export const DIARY_MARK: Record<DiaryKind, { emoji: string; label: string }> = {
  food:       { emoji: '🍽️', label: 'Ate' },
  training:   { emoji: MONTH_KIND.training.emoji, label: 'Trained' },
  watched:    { emoji: EPISODE_EMOJI, label: 'Watched' },
  reading:    { emoji: '📖', label: 'Read' },
  game:       { emoji: '🎮', label: 'Played' },
  task:       { emoji: '✅', label: 'Done' },
  planned:    { emoji: MONTH_KIND.plans.emoji, label: 'Planned' },
  sleep:      { emoji: '😴', label: 'Slept' },
  health:     { emoji: '❤️', label: 'Health' },
  weight:     { emoji: '⚖️', label: 'Weighed' },
  workout:    { emoji: CARDIO_EMOJI, label: 'Workout' },
  supplement: { emoji: '💊', label: 'Supplements' },
  work:       { emoji: '💼', label: 'Work' },
  money:      { emoji: MONTH_KIND.money.emoji, label: 'Spent' },
  closed:     { emoji: '✖️', label: 'Not done' },
}

/** A row's emoji and words: a film is 🎬, an episode 📺 (the Month's), a refund says so. */
export function diaryMark(row: Pick<DiaryRow, 'kind' | 'key'>): { emoji: string; label: string } {
  if (row.kind === 'watched' && row.key.startsWith('watched:movie')) return { emoji: FILM_EMOJI, label: 'Watched a film' }
  if (row.kind === 'watched') return { emoji: EPISODE_EMOJI, label: 'Watched an episode' }
  if (row.kind === 'money' && row.key.startsWith('money:g:')) return { emoji: DIARY_MARK.money.emoji, label: 'Refund' }
  return DIARY_MARK[row.kind]
}

export interface DiaryRow {
  key:    string
  kind:   DiaryKind
  /** "HH:MM"; a meal's is the time it was logged (181) — empty for a log from before that (it sits at its meal's
   *  usual hour), and for a thing of the whole day (health, money, supplements). */
  when:   string
  title:  string
  /** Only what the mark doesn't already say: minutes, an episode, a plan's outcome, "so far". */
  detail: string | null
  /** Lines the title may take (a meal lists its foods, the health row its numbers): 2. */
  lines?: 2
  /** What tapping the row opens — a watch's film or show, a Hevy workout's session, a task, a slot, a Shop thing… —
   *  as on the Month tab's picked day (HappenedList). */
  open?:  HappenedOpen
  /** The part of the day it is listed under (happenedTimeline.partOfMinute over its place in time). */
  part:   DayPart
  /** A thing with a start and an end — a workout, the night, the work day, a timed slot, a reading sitting — drawn
   *  as a block whose height follows its length ("15:26–16:18 · 52 min"). */
  span?:  RowSpan | null
  /** Compared to usual, by fixed rules over the feature's own reads (dayCompare): "40 min less than usual". */
  compare?: string | null
  /** The owner's own words about this row, shown as typed under it: a Check your day note on the question about it
   *  (diary_checks.note). Several are one string, a line each (`withNote`). */
  note?:  string | null
}

/** The row with one more note under it (a line of its own after any it has). */
export function withNote<R extends { note?: string | null }>(row: R, text: string): R {
  if (!/\S/.test(text)) return row
  return { ...row, note: row.note ? `${row.note}\n${text}` : text }
}

/** The night filed under a day (the health rule: the night you woke up from), as the Diary says it. */
export interface DiaryNight {
  /** Hours asleep — the Health page's own total for that night (computeSleepSummary). */
  total:  number
  /** "23:40" / "07:10" from the Watch's sessions (nightBounds); null for a manual night or one without times. */
  bed:    string | null
  wake:   string | null
  /** Entered by hand (a manual night replaces the Watch's, the sleep contract). */
  manual: boolean
}

type TaskRow = {
  id: string; title: string; completed_at: string | null; source_type?: string | null; hevy_workout_id?: string | null
  schedule_block_id?: string | null; occurrence_date?: string | null; status?: string | null; closed_reason?: string | null
  details?: unknown
}

export interface DiaryInput {
  /** yyyy-MM-dd */
  day: string
  /** yyyy-MM-dd; when it is `day`, the day's running numbers say "so far". */
  today?: string
  /** Eaten lines only (Food's diary, never a planned row). A taken dose's line (`logEntry.supplement_schedule_id`)
   *  is the Supplements row's, not a meal's, once the doses have loaded. */
  meals: readonly ({ id: string; source: 'plan' | 'log'; meal_slot: string; title: string; exact?: MacroAmounts; eaten_time?: string | null; logEntry?: { supplement_schedule_id?: string | null } | null } & MacroAmounts)[]
  workouts: readonly { id: string; title: string; start_time: string | null; minutes: number | null; routine_id?: string | null }[]
  watches: readonly { at: string; day: string; kind: 'movie' | 'episode'; title: string; season?: number; episode?: number; tmdbId: number }[]
  reading: readonly { book_id: string; started_at: string; duration_seconds: number }[]
  /** yyyy-MM-dd: the first day the reading read covers (a book first read on `day` is "started" only inside it). */
  readingFrom?: string
  bookTitles: ReadonlyMap<string, string>
  tasksDone: readonly TaskRow[]
  planned: readonly {
    id: string; title: string; start_time: string | null; task_id?: string | null; task_status?: string | null; task_closed_reason?: string | null
    task_workout_id?: string | null; date?: string; end_date?: string | null; duration_minutes?: number; schedule_block_id?: string | null
  }[]
  lastPlayed: { title: string; last_played_at: string } | null
  /** iPhone events over several days that began before `day` and still cover it (useSpanBlocks): a row on each day,
   *  "Day 2 of 5", as the Day plan shows them. */
  spans?: DiaryInput['planned']
  /** The day's tasks closed without being done (useDayTasks().cancelled): Missed, Skipped or Cancelled. */
  tasksClosed?: readonly TaskRow[]
  /** An iPhone calendar the owner unticked: its items are left out of the view, as the Day plan leaves them
   *  (useHiddenImport, D8) — never a filter on a read. */
  hidden?: (refs: ItemRefs) => boolean
  /** The night filed under `day` (diaryNight); null: none recorded. */
  sleep?: DiaryNight | null
  /** The day's Health numbers (the Health page's Day view and Daily's Health card: the same window hooks). */
  health?: { steps: number | null; activeKcal: number | null; restingHr: number | null; hrv: number | null } | null
  /** The newest merged weight on or before `day` (useLatestBodyweight): a row only on the day it was weighed. */
  weight?: { kg: number; date: string; sourceLabel: string } | null
  /** The day's Strava activities to list (monthHappened.shownActivities — the Month's picked day's own rule). */
  activities?: readonly { id: string; title: string; start_date: string | null; minutes: number | null }[]
  /** Apple Health workouts that started that day; a Training session's Apple row is left out (the health rule). */
  healthWorkouts?: readonly {
    id: string; name: string; start_time: string | null; end_time: string | null; duration_seconds: number | null; kcal: number | null
    hevy_workout_id?: string | null; source_app?: string | null
  }[]
  /** The day's supplement doses with their states (supplementDoses.dosesOn); null: not loaded (dose lines stay food). */
  doses?: readonly { scheduleId: string; title: string; time: string; status: 'taken' | 'skipped' | 'due' | 'upcoming' | 'missed' }[] | null
  /** The repeats (useScheduleBlocks): a Work one that occurs on `day` is the work row, with its day's task. */
  repeats?: readonly ({ id: string; title: string; category: string; start_time: string | null; is_job?: boolean } & RepeatRule)[]
  /** The day's repeat-day tasks (useDayTasks().repeatDays): a work day's state and its log. */
  repeatDays?: readonly TaskRow[]
  /** Shop's money events of the day (moneyEvents, a sale left out by the rows), with their things' titles. */
  money?: readonly (HappenedMoney & { day: string })[] | null
  /** The day's water (ml) and the calorie goal, for the header only. */
  waterMl?: number | null
  kcalGoal?: number | null
  /** What "compared to usual" and the highlights read besides the day (dayCompare); missing: they say nothing. */
  history?: DiaryHistory
  /** Check your day's stored answers of the day: a typed note goes on the row its question is about. */
  checkNotes?: readonly Pick<DiaryCheckRow, 'day' | 'check_code' | 'subject' | 'answer' | 'note'>[] | null
}

const pad = (n: number) => String(n).padStart(2, '0')
/** The device's day and clock time of an instant (the owner's phone is on Oslo time). */
function local(iso: string): { day: string; hhmm: string; minutes: number } | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, hhmm: `${pad(d.getHours())}:${pad(d.getMinutes())}`, minutes: d.getHours() * 60 + d.getMinutes() }
}
const clockMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
/** Foods of one meal logged this close together are one sitting (one Diary row). */
const MEAL_GAP_MINUTES = 60
/** Where a meal with no clock time sits among the clock times: its usual hour (Food's MEAL_USUAL_TIME). */
const usualMinutes = (slot: string) => {
  const t = (MEAL_USUAL_TIME as Record<string, string | undefined>)[slot]
  return t ? clockMinutes(t) : 24 * 60
}
const MEDIA_TASK = new Set(['movie', 'tv_series', 'media'])

/** A plan's outcome, read as Daily reads it (dayItems: a passed repeat day is Missed, never Skipped). */
function plannedState(p: DiaryInput['planned'][number]): string | null {
  if (p.task_status === 'done') return 'done'
  if (p.task_status === 'cancelled') return p.task_closed_reason === 'missed' ? 'missed' : 'skipped'
  return null
}

/** A closed task's word: Missed (a day that passed unticked, 156), Skipped (a repeat's day the owner skipped), else
 *  Cancelled — as Daily reads them (dayItems.taskState / repeatState). */
function closedWord(t: TaskRow): 'missed' | 'skipped' | 'cancelled' {
  if (t.closed_reason === 'missed') return 'missed'
  return t.schedule_block_id && t.occurrence_date ? 'skipped' : 'cancelled'
}

/** A repeat's day as Daily reads it (dayItems.repeatState): its task's state, else missed once the day is over. */
function repeatDayState(task: TaskRow | null | undefined, day: string, today: string | undefined): 'done' | 'skipped' | 'missed' | 'open' {
  if (task?.status === 'done') return 'done'
  if (task?.status === 'cancelled') return task.closed_reason === 'missed' ? 'missed' : 'skipped'
  return today && day < today ? 'missed' : 'open'
}

const isTrainingTask = (t: TaskRow) => t.source_type === 'training_session'
const taskOpen = (t: TaskRow): HappenedOpen => (isTrainingTask(t) ? { kind: 'training-task', taskId: t.id } : { kind: 'task', id: t.id })
const round = (n: number, d = 0) => { const p = 10 ** d; return Math.round(n * p) / p }
const count = (n: number) => round(n).toLocaleString('en-GB')
/** A no-break space: a count stays with its word when a two-line title wraps ("1 missed", "rest HR 54"). */
const NB = '\u00a0'
/** A day-long thing (health, money) sorts after every moment of the day. */
const LAST = 24 * 60
/** The whole-day rows (doses, health, weight, money) group at the very end, after any row with no time. */
const WHOLE_DAY = LAST + 1

/** The night filed under `day` — the night you woke up from, never an older one (nightEndingOn) — with its bed and
 *  wake times from the Watch's merged sessions (the Health page's nightBounds over the points of that night). */
export function diaryNight(points: readonly HealthMetric[], nights: readonly { date: string; total: number }[], day: string): DiaryNight | null {
  const night = nightEndingOn(nights, day)
  if (!night) return null
  const own = points.filter(p => sleepNightKey(p) === day)
  const manual = manualNightKeys(own).has(day)
  const b = manual ? null : nightBounds(extractSleepSessions(own, day))
  const clock = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
  return { total: night.total, bed: b ? clock(b.onsetMs) : null, wake: b ? clock(b.wakeMs) : null, manual }
}

/** The work day on `day`: the job (the Work repeat marked My job) when it occurs then (recurrence.occursOn, the only test) and its day's task —
 *  the task's state and its log (items/workLog). A skipped day is listed (its task is the work day's, never a
 *  Skipped row) and shows nothing — unless it was skipped On leave (225): then it says so. A day skipped today or
 *  ahead left the repeat (142's split): its task still makes it the repeat's day. */
function workDays(input: DiaryInput) {
  const out: { plan: NonNullable<DiaryInput['repeats']>[number]; task: TaskRow | null; state: ReturnType<typeof repeatDayState> }[] = []
  for (const plan of input.repeats ?? []) {
    // The job only (225; owner, 12.12.2026: "So just this one spesfic task should be like this not other work tasks"):
    // any other Work repeat's day is a task like any other (Done, Skipped …).
    if (plan.category !== 'work' || plan.is_job !== true) continue
    if (input.hidden?.({ scheduleBlockId: plan.id })) continue
    const task = (input.repeatDays ?? []).find(t => t.schedule_block_id === plan.id && t.occurrence_date === input.day) ?? null
    if (!task && !occursOn(plan, input.day)) continue
    out.push({ plan, task, state: repeatDayState(task, input.day, input.today) })
  }
  return out
}

/** "Office", "Acme" — the place logged, else the repeat's own name ("Work" itself says nothing new). */
function workName(title: string, log: ReturnType<typeof workLogOf>): string | null {
  if (log?.where) return WORK_WHERE_LABEL[log.where]
  const t = title.trim()
  return t && t.toLowerCase() !== 'work' ? t : null
}

/** "08:12–16:05", "in 08:12" — the log's times without the place (the title has it). */
const workTimes = (log: ReturnType<typeof workLogOf>) => (log ? workLogLine({ in: log.in, out: log.out }) || null : null)

/**
 * The day's rows in time order (a meal at its usual hour); a row with no time
 * sorts last. One thing is one row: a done task with its slot that day shows
 * once, at the slot; a training session that synced shows once, as Trained;
 * a done episode or film task that already shows as Watched doesn't show
 * again as Done; a taken dose shows in the Supplements row, not as food; a work
 * day's task is the Work row; a Training session's Apple Health row is the
 * session's.
 */
export function buildDiary(input: DiaryInput): DiaryRow[] {
  type Built = Omit<DiaryRow, 'part'>
  const rows: { row: Built; sort: number }[] = []
  const push = (row: Built, sort: number) => rows.push({ row, sort })
  // Which row a thing's id (a task, a slot, a repeat) is on — where a Check your day note about it goes.
  const rowOf = new Map<string, string>()
  const soFar = input.today === input.day
  const hidden = (refs: ItemRefs) => !!input.hidden?.(refs)
  const history = input.history ?? {}

  // The night you woke up from: bed → wake as a block, at the wake time, its length Health's hours asleep (a manual
  // night has no times: a row at the start of the morning).
  if (input.sleep) {
    const n = input.sleep
    const span: RowSpan | null = !n.manual && n.bed && n.wake ? { from: n.bed, to: n.wake, minutes: Math.round(n.total * 60) } : null
    push({
      key: 'sleep', kind: 'sleep', when: n.wake ?? '', detail: span ? null : formatSleepHours(n.total), span,
      title: n.manual ? 'Slept (entered by hand)' : 'Slept',
      compare: sleepVsUsual(history.nights, input.day, n.total),
      open: { kind: 'page', to: `/health?date=${input.day}&period=day&section=sleep` },
    }, n.wake ? clockMinutes(n.wake) : PART_START.morning)
  }

  // A taken dose's food line is the Supplements row's (each thing once) — while the doses are there to show it.
  const meals = input.doses ? input.meals.filter(m => !m.logEntry?.supplement_schedule_id) : input.meals

  // Food's own grouping and eaten kcal (foodGlance.mealsBySlot), every food listed by name (no amounts). A meal sits
  // at the time it was logged (181 — owner, 31.10.2026: "log times … so I can see on my diary"): foods logged
  // within MEAL_GAP_MINUTES of each other are one sitting, one row at its first time (a breakfast tapped in over a
  // few minutes stays one row); a longer gap starts another (a 10:30 and a 16:05 snack). A log from before 181 has
  // no time and sits at its meal's usual hour.
  for (const g of mealsBySlot(meals)) {
    const sittings: { time: string; items: typeof g.items }[] = []
    const timed = g.items
      .map(m => ({ m, t: eatenTimeLabel(m.eaten_time) }))
      .filter((x): x is { m: typeof g.items[number]; t: string } => x.t !== null)
      .sort((a, b) => clockMinutes(a.t) - clockMinutes(b.t))
    let last = -Infinity
    for (const { m, t } of timed) {
      const at = clockMinutes(t)
      if (sittings.length && at - last <= MEAL_GAP_MINUTES) sittings[sittings.length - 1].items.push(m)
      else sittings.push({ time: t, items: [m] })
      last = at
    }
    const untimed = g.items.filter(m => eatenTimeLabel(m.eaten_time) === null)
    if (untimed.length) sittings.push({ time: '', items: untimed })
    for (const s of sittings) {
      const kcal = sittings.length === 1 ? g.kcal : eatenTotals(s.items).calories
      push({
        key: s.time ? `food:${g.slot}:${s.time}` : `food:${g.slot}`, kind: 'food', when: s.time, lines: 2,
        title: `${g.name} · ${s.items.map(m => splitTitleQty(m.title).name).join(', ')}`, detail: kcal > 0 ? `${kcal} kcal` : null,
      }, s.time ? clockMinutes(s.time) : usualMinutes(g.slot))
    }
  }

  // Supplements: one row for the day's doses (supplementDoses' states) — taken and skipped; missed on a past day only
  // (dosesOn says so); a dose still to come today is the reminders' job, not the diary's.
  if (input.doses) {
    // One word for a dose not marked (review, 14.12.2026): "missed" on a day that passed, "not taken yet" today (a due
    // one; one still to come isn't counted).
    const doses = input.doses.filter(d => d.status === 'taken' || d.status === 'skipped' || d.status === 'missed' || d.status === 'due')
    if (doses.length) {
      const n = (s: string) => doses.filter(d => d.status === s).length
      const names = [...new Set(doses.map(d => d.title))]
      // The counts go in the title (two lines), not the detail: beside a long detail the names would be cut to nothing.
      const word: Record<'taken' | 'skipped' | 'missed' | 'due', string> = { taken: 'taken', skipped: 'skipped', missed: 'missed', due: `not${NB}taken${NB}yet` }
      const counts = (['taken', 'skipped', 'missed', 'due'] as const).filter(w => n(w)).map(w => `${n(w)}${NB}${word[w]}`)
      // A whole-day row: with the other whole-day rows at the end, never between timed rows (review, 14.12.2026).
      push({ key: 'supplements', kind: 'supplement', when: '', title: [names.join(', '), ...counts].join(' · '), detail: null, lines: 2 }, WHOLE_DAY)
    }
  }

  const shownWorkouts = new Set<string>()
  for (const w of input.workouts) {
    const t = w.start_time ? local(w.start_time) : null
    if (t && t.day !== input.day) continue
    shownWorkouts.add(w.id)
    const span = spanFrom(w.start_time, w.minutes)
    push({ key: `training:${w.id}`, kind: 'training', when: t?.hhmm ?? '–', title: w.title, detail: !span && w.minutes ? `${w.minutes} min` : null, span,
      compare: workoutVsUsual(history.workouts, w, input.day), open: { kind: 'workout', id: w.id } }, t?.minutes ?? 24 * 60)
  }

  // Apple Health's own workouts (a walk, a ride): a Training session's Apple row is the session's (Trained above).
  // 🏃 for cardio, 🏋️ for strength (one rule with the Month: CARDIO_EMOJI).
  const watchStarts: number[] = []
  for (const w of input.healthWorkouts ?? []) {
    if (isTrainingSessionRow(w, isStrengthWorkout)) continue
    const t = w.start_time ? local(w.start_time) : null
    if (!t || t.day !== input.day) continue
    if (w.start_time) watchStarts.push(Date.parse(w.start_time))
    const minutes = w.duration_seconds ? Math.round(w.duration_seconds / 60) : null
    const span = spanFrom(w.start_time, minutes, w.end_time)
    push({
      key: `workout:${w.id}`, kind: isStrengthWorkout(w.name) ? 'training' : 'workout', when: t.hhmm, title: w.name || 'Workout', span,
      detail: [!span && minutes ? `${minutes} min` : '', w.kcal != null ? `${round(w.kcal)} kcal` : ''].filter(Boolean).join(' · ') || null,
      open: { kind: 'health-workout', id: w.id },
    }, t.minutes)
  }

  // Strava activities, as the Month's picked day lists them (monthHappened.shownActivities: one a plan stands for is
  // the plan's). One the Watch recorded too (a Watch workout starting within 5 minutes of it) is that row already —
  // each thing once.
  for (const a of input.activities ?? []) {
    const t = a.start_date ? local(a.start_date) : null
    if (!t || t.day !== input.day) continue
    const at = Date.parse(a.start_date!)
    if (watchStarts.some(s => Math.abs(s - at) <= 5 * 60_000)) continue
    // 🏋️ for a strength activity (the Watch's own check), 🏃 else; it opens Training's Strava log (Training keeps no
    // page per day).
    const span = spanFrom(a.start_date, a.minutes)
    push({ key: `activity:${a.id}`, kind: isStrengthWorkout(a.title) ? 'training' : 'workout', when: t.hhmm, title: a.title || 'Activity', span,
      detail: !span && a.minutes ? `${a.minutes} min` : null, open: { kind: 'page', to: '/training?tab=log&view=strava' } }, t.minutes)
  }

  const watchedTitles: string[] = []
  input.watches.forEach((w, i) => {
    if (w.day !== input.day) return
    const t = local(w.at)
    watchedTitles.push(w.title)
    // The episode as the owner writes it, "S2E11" (owner, 11.12.2026) — the Month's own code (monthLines.episodeCode).
    push({ key: `watched:${w.kind}:${w.tmdbId}:${w.at}:${i}`, kind: 'watched', when: t?.hhmm ?? '–', title: w.title, detail: w.kind === 'episode' ? episodeCode(w.season, w.episode) : null,
      ...(Number.isInteger(w.tmdbId) ? { open: { kind: 'media' as const, tmdbId: w.tmdbId, mediaType: w.kind === 'movie' ? 'movie' as const : 'tv' as const } } : {}) }, t?.minutes ?? 24 * 60)
  })

  // Reading: one row per book, from its first page turn that day to the end of its last sitting, as a block whose
  // length is the day's minutes read.
  const books = readingByBook(input)
  for (const [id, b] of books) {
    const minutes = Math.round(b.seconds / 60)
    if (minutes < 1) continue
    const to = local(new Date(b.endMs).toISOString())
    const span: RowSpan | null = to && to.day === input.day && to.minutes > b.first ? { from: b.hhmm, to: to.hhmm, minutes } : null
    push({ key: `reading:${id}`, kind: 'reading', when: b.hhmm, title: input.bookTitles.get(id) ?? 'A book', detail: span ? null : `${minutes} min`, span, open: { kind: 'book', id } }, b.first)
  }

  if (input.lastPlayed) {
    const t = local(input.lastPlayed.last_played_at)
    if (t && t.day === input.day) push({ key: 'game:last', kind: 'game', when: t.hhmm, title: input.lastPlayed.title, detail: null }, t.minutes)
  }

  // Work: the day of a Work repeat, at its In time (else the repeat's start), with the log's times (owner,
  // 07.12.2026: "home or office, in and out times"). Its day's task is this row, never also Done or Missed.
  const workTasks = new Set<string>()
  for (const { plan, task, state } of workDays(input)) {
    if (task) workTasks.add(task.id)
    const log = workLogOf(task?.details)
    if (state === 'skipped' && log?.where !== 'leave') continue
    const name = workName(plan.title, log)
    const at = log?.in ?? plan.start_time?.slice(0, 5) ?? ''
    // In and Out both logged: the work day is a block from In to Out.
    const span = log?.where !== 'leave' ? spanOfClock(log?.in, log?.out) : null
    rowOf.set(plan.id, `work:${plan.id}`)
    push({
      key: `work:${plan.id}`, kind: 'work', when: at, title: name ? `Work · ${name}` : 'Work', span,
      detail: state === 'missed' ? 'missed' : log?.where === 'leave' ? log.why ?? null : span ? null : workTimes(log),
      compare: span ? workVsUsual(usualWorkDay(history.workDays, plan.id, input.day), log) : null,
      open: { kind: 'repeat-day', id: plan.id, date: input.day },
    }, at ? clockMinutes(at) : LAST)
  }

  // Slots with a time, and an iPhone event over several days on each of its days ("Day 2 of 5", as the Day plan).
  const slotted = new Set<string>()
  for (const p of [...input.planned, ...(input.spans ?? [])]) {
    const span = p.end_date && p.date ? spanDay({ date: p.date, end_date: p.end_date, start_time: p.start_time, duration_minutes: p.duration_minutes ?? 0 }, input.day) : null
    if (!p.start_time && !span) continue
    if (hidden({ taskId: p.task_id ?? null, blockId: p.id, scheduleBlockId: p.schedule_block_id ?? null })) {
      if (p.task_id) slotted.add(p.task_id)
      continue
    }
    if (p.task_id) slotted.add(p.task_id)
    // The job's day with a slot of its own (On leave today — 142's split — or a This day time change) is the Work
    // row already: never a second row.
    if (p.task_id && workTasks.has(p.task_id)) continue
    // A training slot whose session synced shows as its workout (Trained), once.
    if (p.task_workout_id && shownWorkouts.has(p.task_workout_id)) continue
    // A later day of a span runs from midnight; an all-day one has no time: both are things of the whole day.
    const later = !!span && p.date !== input.day
    const hhmm = !later && p.start_time ? p.start_time.slice(0, 5) : ''
    const done = p.task_status === 'done'
    // A one-day slot with a length is a block from its start.
    const block = !span && hhmm && p.duration_minutes ? slotSpan(hhmm, p.duration_minutes) : null
    rowOf.set(p.id, `planned:${p.id}`)
    if (p.task_id) rowOf.set(p.task_id, `planned:${p.id}`)
    push({
      key: `planned:${p.id}`, kind: done ? 'task' : 'planned', when: hhmm, title: p.title, span: block,
      detail: [span ? spanText(span) : '', done ? '' : plannedState(p) ?? ''].filter(Boolean).join(' · ') || null,
      open: { kind: 'plan-block', blockId: p.id },
    }, hhmm ? clockMinutes(hhmm) : LAST)
  }

  for (const task of input.tasksDone) {
    if (slotted.has(task.id) || workTasks.has(task.id)) continue
    if (hidden({ taskId: task.id, scheduleBlockId: task.schedule_block_id ?? null })) continue
    if (task.source_type === 'training_session' && task.hevy_workout_id && shownWorkouts.has(task.hevy_workout_id)) continue
    if (task.source_type && MEDIA_TASK.has(task.source_type) && watchedTitles.some(w => task.title.includes(w))) continue
    const t = task.completed_at ? local(task.completed_at) : null
    if (t && t.day !== input.day) continue
    rowOf.set(task.id, `task:${task.id}`)
    push({ key: `task:${task.id}`, kind: 'task', when: t?.hhmm ?? '–', title: task.title, detail: null, open: taskOpen(task) }, t?.minutes ?? 24 * 60)
  }

  // Missed, skipped and cancelled: a missed day's time is the database's close, not the owner's — it has none here.
  for (const task of input.tasksClosed ?? []) {
    if (slotted.has(task.id) || workTasks.has(task.id)) continue
    if (hidden({ taskId: task.id, scheduleBlockId: task.schedule_block_id ?? null })) continue
    const word = closedWord(task)
    const t = word !== 'missed' && task.completed_at ? local(task.completed_at) : null
    if (t && t.day !== input.day) continue
    rowOf.set(task.id, `closed:${task.id}`)
    push({ key: `closed:${task.id}`, kind: 'closed', when: t?.hhmm ?? '', title: task.title, detail: word, open: taskOpen(task) }, t?.minutes ?? LAST)
  }

  // The day's Health numbers, as the Health card shows them; today's are "so far".
  const h = input.health
  if (h) {
    const parts = [
      h.steps != null ? `${count(h.steps)}${NB}steps` : '',
      h.activeKcal != null ? `${count(h.activeKcal)}${NB}active${NB}kcal` : '',
      h.restingHr != null ? `rest${NB}HR${NB}${round(h.restingHr)}` : '',
      h.hrv != null ? `HRV${NB}${round(h.hrv)}${NB}ms` : '',
    ].filter(Boolean)
    if (parts.length) {
      push({ key: 'health', kind: 'health', when: '', title: parts.join(' · '), lines: 2, detail: soFar ? 'so far' : null,
        compare: input.today ? stepsVsUsual(history.steps, input.day, input.today, h.steps)?.text ?? null : null,
        open: { kind: 'page', to: `/health?date=${input.day}&period=day` } }, WHOLE_DAY)
    }
  }

  // A weigh-in day: the one merged series' value (scale first), with where it came from.
  if (input.weight && input.weight.date === input.day) {
    push({ key: 'weight', kind: 'weight', when: '', title: `Weighed ${round(input.weight.kg, 1)} kg`, detail: input.weight.sourceLabel,
      open: { kind: 'page', to: `/health?date=${input.day}&period=day&section=body` } }, WHOLE_DAY)
  }

  // Money: each purchase, cost and refund the Month's money line counts (Shop's moneyEvents; a sale is not spending).
  for (const e of input.money ?? []) {
    if (e.day !== input.day || e.kind === 'sold') continue
    push({ key: `money:${e.key}`, kind: 'money', when: '', title: moneyName(e), detail: moneyAmountWords(e), open: { kind: 'shop-item', id: e.id } }, WHOLE_DAY + 1)
  }

  placeNotes(input, rows, rowOf)
  return rows.map((r, i) => ({ ...r, i })).sort((a, b) => a.sort - b.sort || a.i - b.i).map(r => ({ ...r.row, part: partOfMinute(r.sort) }))
}

/** A slot's block: from its start for its length (one that runs past midnight ends at its clock time). */
function slotSpan(hhmm: string, minutes: number): RowSpan | null {
  if (!(minutes >= 1)) return null
  const end = (clockMinutes(hhmm) + minutes) % DAY_MINUTES
  return { from: hhmm, to: `${pad(Math.floor(end / 60))}:${pad(end % 60)}`, minutes }
}

/** The day's reading per book: its first page turn, the end of its last sitting and the seconds read. */
function readingByBook(input: Pick<DiaryInput, 'reading' | 'day'>) {
  const books = new Map<string, { first: number; hhmm: string; seconds: number; endMs: number }>()
  for (const r of input.reading) {
    const t = local(r.started_at)
    if (!t || t.day !== input.day) continue
    const end = Date.parse(r.started_at) + Math.max(0, r.duration_seconds) * 1000
    const b = books.get(r.book_id)
    if (!b) books.set(r.book_id, { first: t.minutes, hhmm: t.hhmm, seconds: r.duration_seconds, endMs: end })
    else {
      b.seconds += r.duration_seconds
      b.endMs = Math.max(b.endMs, end)
      if (t.minutes < b.first) { b.first = t.minutes; b.hhmm = t.hhmm }
    }
  }
  return books
}

/** What a stored answer says, in a row's words. */
const ANSWER_WORD: Record<DiaryCheckRow['answer'], string> = { fine: 'fine', not_tracked: 'not tracked', unknown: 'not sure' }

/**
 * Check your day's typed notes on the row their question is about (owner, 14.12.2026: "Notes on the right row"):
 * a sleep note on the night, a work note on the work day, a training note on the session's slot or task, a dose note
 * on the Supplements row, a food note on the day's first meal. The owner's words are shown as typed. A question whose
 * thing has no row (no night recorded, nothing eaten logged) gets a row of its own with the answer — the note is
 * never left out.
 */
function placeNotes(input: DiaryInput, rows: { row: Omit<DiaryRow, 'part'>; sort: number }[], rowOf: ReadonlyMap<string, string>) {
  const at = (key: string | undefined) => (key ? rows.findIndex(r => r.row.key === key) : -1)
  for (const a of input.checkNotes ?? []) {
    if (a.day !== input.day || !a.note || !/\S/.test(a.note)) continue
    const subjectId = a.subject.split('|')[0]
    let i: number
    let own: { key: string; kind: DiaryKind; title: string; sort: number }
    switch (a.check_code) {
      case 'sleep_missing': case 'sleep_cut': case 'sleep_odd':
        i = at('sleep'); own = { key: 'note:sleep', kind: 'sleep', title: 'Sleep', sort: PART_START.morning }; break
      case 'work_where': case 'work_times':
        i = at(rowOf.get(subjectId)); own = { key: `note:work:${subjectId}`, kind: 'work', title: 'Work', sort: LAST }; break
      case 'training_open':
        i = at(rowOf.get(subjectId)); own = { key: `note:training:${subjectId}`, kind: 'training', title: 'Training', sort: LAST }; break
      case 'dose_open':
        i = at('supplements'); own = { key: 'note:supplements', kind: 'supplement', title: 'Supplements', sort: WHOLE_DAY }; break
      case 'food_none':
        i = rows.findIndex(r => r.row.kind === 'food'); own = { key: 'note:food', kind: 'food', title: 'Food', sort: LAST }; break
      default: continue
    }
    if (i < 0) {
      i = at(own.key)
      if (i < 0) {
        rows.push({ row: { key: own.key, kind: own.kind, when: '', title: own.title, detail: ANSWER_WORD[a.answer] ?? null }, sort: own.sort })
        i = rows.length - 1
      }
    }
    rows[i] = { ...rows[i], row: withNote(rows[i].row, a.note) }
  }
}

/** The day's highlights (dayCompare's rules), from the same input as its rows: at most 4, ranked. */
export function diaryHighlights(input: DiaryInput): DayHighlight[] {
  if (!input.today) return []
  const hidden = (refs: ItemRefs) => !!input.hidden?.(refs)
  const job = workDays(input).find(w => w.state !== 'skipped')
  const log = job ? workLogOf(job.task?.details) : null
  const missedTraining = (input.tasksClosed ?? [])
    .filter(t => isTrainingTask(t) && t.closed_reason === 'missed' && !hidden({ taskId: t.id, scheduleBlockId: t.schedule_block_id ?? null }))
    .map(t => t.title)
  // A book is started on the day its first page turn in the reading read falls on — only when the read reaches far
  // enough back to know (a month before the day).
  const startedBooks: { title: string }[] = []
  if (input.readingFrom && input.readingFrom <= addDaysIso(input.day, -30)) {
    const firstDay = new Map<string, string>()
    for (const r of input.reading) {
      const t = local(r.started_at)
      if (!t) continue
      const was = firstDay.get(r.book_id)
      if (!was || t.day < was) firstDay.set(r.book_id, t.day)
    }
    for (const [id, b] of readingByBook(input)) {
      if (firstDay.get(id) === input.day && Math.round(b.seconds / 60) >= 1) startedBooks.push({ title: input.bookTitles.get(id) ?? 'A book' })
    }
  }
  const startedShows = [...new Set(input.watches.filter(w => w.day === input.day && w.kind === 'episode' && w.season === 1 && w.episode === 1).map(w => w.title))]
    .map(title => ({ title }))
  return dayHighlights({
    day: input.day, today: input.today,
    sleepHours: input.sleep?.total ?? null,
    steps: input.health?.steps ?? null,
    work: job && log?.in && log.out && log.where !== 'leave' ? { planId: job.plan.id, in: log.in, out: log.out } : null,
    missedTraining, startedBooks, startedShows,
    history: input.history ?? {},
  })
}

/**
 * What happened's subtitle: one place per number — only what no row and no header already says: the water tracker's
 * litres and Shop's day sum (moneyByDay) — "💧 2.10 L · 💸 3 290 NOK". The kcal is the page header's; sleep, work,
 * steps and workouts are their own rows; the day sum is left out when it is the day's only money row (it would say the
 * same twice). The parts, each kept whole (wrapping between them, never inside one); none, no subtitle of numbers.
 */
export function diarySummary(input: DiaryInput): string[] {
  const parts: string[] = []
  if (input.waterMl) parts.push(`💧 ${litres(input.waterMl)} L`)
  const events = (input.money ?? []).filter(e => e.day === input.day)
  const rows = events.filter(e => e.kind !== 'sold')
  const spent: Amount | undefined = input.money ? moneyByDay(events).get(input.day) : undefined
  const spentText = moneyText(spent)
  if (spentText && rows.length > 1) parts.push(`${DIARY_MARK.money.emoji} ${spentText}`)
  return parts
}
