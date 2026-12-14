// ─────────────────────────────────────────────────────────────────────────────
//  The `claude` function · one day's facts (the day story, phase 3)
//
//  The owner (11.12.2026): "Also add more auto things I have done that day on diary. Like a auto diary about what i did
//  how was my day my health..."; (12.12.2026): "Every night as batch. But give it some detail."
//
//  AI last: every fact, number, time, duration, difference and the time order of the day is worked out here, by code,
//  from rows day-data.ts read. The model only turns the prepared text (`dayFactsText`) and the owner's own short words
//  into prose. Nothing here touches the network or the database, so each rule is checked on its own
//  (scripts/verify-day-story.cjs).
//
//  The day is the Oslo day (osloMidnight(D) to osloMidnight(D+1)), whatever clock the server has. A rule the app already
//  has is used as the app has it: the sleep contract (week-facts' third copy, the night filed under the day you woke up),
//  steps and energy collapsed per hour (week-facts), resting heart rate the day's latest and HRV the day's average
//  (healthAggregate's computeDailySeries, mirrored in `dayLatest` / `dayAverage`), the bodyweight merge, the Training
//  session's Apple Health row and the workout's energy (the Diary's own modules, copied in whole or picked by the build
//  script: `<diary-shared>`), the job day's log (`jobWorkLog`, a hand mirror of items/workLog's workLogOf), a closed
//  task's word (diaryTimeline's closedWord). verify-day-story runs every mirror beside its original.
//
//  Every free text from a sync or the browser (a title, a name, a note, the owner's own words) is input: `dataLine` makes
//  it one line, cuts it and escapes & < >, so nothing can close a tag; a title is then put in double quotes. A section with
//  nothing in it says NOTHING RECORDED; one whose read failed says COULD NOT BE READ, never "nothing".
// ─────────────────────────────────────────────────────────────────────────────

import { dataLine } from './chat-tools.ts'
import {
  dailySums, dmy, dur, grp, r1, mergeSleepSessions, num, numOrNull, obj, osloClock, osloDay, osloMidnight, sdur, sgn, shiftDay, sleepNightKey,
  sleepNights, str, timeMs, trainingFacts, type TrainingRows, type WeekRange,
} from './week-facts.ts'
import { energyKcal } from '../../src/features/health/workoutRaw.ts'
import { isStrengthWorkout } from '../../src/features/health/workoutKinds.ts'
import { isTrainingSessionRow } from '../../src/features/training/workoutHealthMatch.ts'
import { BODYWEIGHT_SOURCE_LABEL, mergeBodyweight, type BodyweightInputs } from '../../src/features/health/bodyweight.ts'
import { mealSittings, NAMED_MEAL_SLOTS } from '../../src/features/daily/mealSittings.ts'

type FactRow = Record<string, unknown>

/** The day story's walls and sizes: code's, never a setting. */
export const STORY_LIMITS = {
  /** A story is written when at least this many kinds of things were recorded, or the owner wrote Diary words (owner, 13.12.2026). */
  minSections: 3,
  /** The app's Write / Write again: at most this many a day (counted from the ledger since Oslo midnight). */
  appMakesPerDay: 5,
  /** The button may write a story for a day this many days back at most (today is never over). */
  daysBack: 30,
  /** The whole text the model reads. */
  textMax: 12_000,
  /** The owner's Diary words, and one check note; at most this many notes. */
  wordsMax: 1_500,
  noteMax: 300,
  notesMax: 8,
  /** Titles of one kind (tasks done, missed …), and lines of the timeline. */
  titlesMax: 20,
  timelineMax: 60,
  /** Fewer timeline lines than this: a short day (`facts.short`: a rewrite of it is written anyway). */
  shortTimeline: 8,
  /** Sittings sent to be named, foods listed in one, and rows the owner's words may be placed on. */
  mealsMax: 12,
  foodsMax: 12,
  rowsMax: 40,
  /** A free text's length in a line (a title, a name). */
  titleMax: 80,
  /** "Usual" sleep: the nights before, and how many must be known. */
  usualNights: 14,
  usualMin: 5,
} as const

/** The app's number format (the Diary's header and the Health row write "7,073 steps", "1,681 kcal"): a comma between
 *  thousands, so the story keeps it (coordinator, 14.12.2026). Money is not in the story. */
const thousands = (s: string) => s.replace(/(\d) (?=\d{3}(?!\d))/g, '$1,')
const grpc = (v: number) => thousands(grp(v))
const sgnc = (d: number, unit = '') => thousands(sgn(d, unit))

const OSLO_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad = (n: number) => String(n).padStart(2, '0')
const clockOf = (minute: number) => `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`

const avgOf = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

/** An Oslo minute of the day (0 … 1439) for an instant, and the Oslo day it falls on. */
function osloMinute(ms: number): { day: string; minute: number } {
  const at = new Date(ms)
  const { hour, minute } = osloClock(at)
  return { day: osloDay(at), minute: hour * 60 + minute }
}

/** A title as the model reads it: one line, cut, escaped, in double quotes (a quote mark inside becomes '). */
export function quoted(value: unknown, max: number = STORY_LIMITS.titleMax): string {
  return `"${dataLine(value, max).replace(/["“”]/g, "'")}"`
}

/** The one-day range trainingFacts and readTraining take (the day is its own "week"). */
export function dayRange(day: string): WeekRange {
  return { start: day, end: day, days: [day], startAt: osloMidnight(day).toISOString(), endAt: osloMidnight(shiftDay(day, 1)).toISOString(), prevStart: shiftDay(day, -7) }
}

/**
 * The scheduled story's window: the timer fires at 20 past the hour from 02 to 08 UTC; code acts only when it is 04 to 10
 * in Oslo (04:20–09:20 in winter, 04:20–10:20 in summer) and always writes YESTERDAY in Oslo, worked out here — a
 * schedule request never names a day. `lastTry`: from 09:00 the story is written with whatever has synced.
 */
export function storyWindow(now: Date): { day: string; lastTry: boolean } | null {
  const { hour } = osloClock(now)
  if (hour < 4 || hour > 10) return null
  return { day: shiftDay(osloDay(now), -1), lastTry: hour >= 9 }
}

/** The days the button may write: from 30 days back to yesterday (Oslo). */
export function storyDayAllowed(day: string, now: Date): boolean {
  const today = osloDay(now)
  return day >= shiftDay(today, -STORY_LIMITS.daysBack) && day <= shiftDay(today, -1)
}

// ── The rows day-data.ts reads ──────────────────────────────────────────────

export interface DayRows {
  /** The verified owner of the rows (a joined row of anyone else's is never named). */
  user_id: string
  day: string
  /** The phone posted a health row after the day ended. */
  synced: boolean
  /** `sleep_analysis` rows dated from 16 days before the day to the day after. */
  sleep: FactRow[]
  /** The owner confirmed the night complete (migration 164). */
  confirmed: boolean
  /** step_count, active_energy, resting_heart_rate and heart_rate_variability rows of the day and the 7 days before. */
  metrics: FactRow[]
  /** The three weight sources of the 30 days up to the day, as bodyweight.ts takes them. */
  bodyweight: BodyweightInputs
  /** Hevy workouts of the day and the 28 days before (for "best before"). */
  training: TrainingRows
  /** Apple Health workouts that started in the day. */
  watch: FactRow[]
  /** Eaten food lines of the day and the 7 days before. */
  food: FactRow[]
  water: FactRow[]
  targets: FactRow | null
  /** supplement_doses(owner, day, day, end of the day): every dose with its status. */
  doses: FactRow[]
  /** My job (225) and its day's task (156), or null when no repeat is My job. */
  job: { id: string; title: string; task: FactRow | null } | null
  /** Tasks closed (completed_at) in the day and the 7 days before. */
  tasks: FactRow[]
  /** Watches of the day (media_watches, 149). */
  watches: FactRow[]
  /** Reading events of the day, and the titles of their books. */
  reading: FactRow[]
  books: FactRow[]
  /** The game last played in the day, or null. */
  game: FactRow | null
  /** The day's "Check your day" answers (224). */
  checks: FactRow[]
  /** The owner's Diary words of the day (170), or null. */
  words: string | null
  /** The day's slots that have a task (time_blocks dated the day, with their task's status and owner). */
  blocks: FactRow[]
}

// ── Sleep ───────────────────────────────────────────────────────────────────

/**
 * Bed and wake of the night filed under `day`, as Oslo instants: the earliest start and the latest end of the sessions the
 * sleep contract keeps (mergeSleepSessions) — the Diary's diaryNight (nightBounds over extractSleepSessions). A manual
 * night has no times. Null without timed sessions.
 */
export function nightClock(rows: FactRow[], day: string): { bedMs: number; wakeMs: number } | null {
  const own = rows.filter(r => sleepNightKey(r) === day)
  if (own.some(r => r.source === 'manual')) return null
  const kept = mergeSleepSessions(own.filter(r => typeof obj(r.value).totalSleep === 'number'))
  let bed = Infinity, wake = -Infinity
  for (const r of kept) {
    const v = obj(r.value)
    const start = timeMs(v.sleepStart), end = timeMs(v.sleepEnd)
    if (start === null || end === null || end <= start) continue
    bed = Math.min(bed, start)
    wake = Math.max(wake, end)
  }
  return Number.isFinite(bed) && Number.isFinite(wake) ? { bedMs: bed, wakeMs: wake } : null
}

/** The circular mean of clock times (minutes after midnight): healthTrendStats' clockMean, mirrored (verify-ai-sleep-merge). */
export function clockMean(minutes: readonly number[]): number | null {
  const vals = minutes.filter(m => Number.isFinite(m))
  if (!vals.length) return null
  let s = 0, c = 0
  for (const m of vals) { const a = (m / 1440) * 2 * Math.PI; s += Math.sin(a); c += Math.cos(a) }
  let center = (Math.atan2(s, c) / (2 * Math.PI)) * 1440
  if (center < 0) center += 1440
  return Math.round(center) % 1440
}

/** The signed distance between two clock times on the circle: -720 … 720 minutes. */
function clockDiff(a: number, b: number): number {
  return ((a - b + 1440 + 720) % 1440) - 720
}

function laterEarlier(diff: number, what: string): string {
  if (diff === 0) return `${what} at the usual time`
  return `${what} ${dur(Math.abs(diff) / 60)} ${diff > 0 ? 'later' : 'earlier'}`
}

export interface SleepFacts {
  lines: string[]
  /** The wake time on the day, for the timeline (Oslo minute), with the bed time. */
  wake: { minute: number; bed: string | null } | null
}

export function sleepFacts(rows: DayRows): SleepFacts | null {
  const nights = sleepNights(rows.sleep)
  const night = nights.find(n => n.date === rows.day)
  if (!night) return null
  const clock = nightClock(rows.sleep, rows.day)
  const bed = clock ? osloMinute(clock.bedMs) : null
  const wake = clock ? osloMinute(clock.wakeMs) : null
  const stages = [
    night.deep > 0 ? `deep ${dur(night.deep)}` : '', night.rem > 0 ? `REM ${dur(night.rem)}` : '',
    night.core > 0 ? `core ${dur(night.core)}` : '', night.awake > 0 ? `awake ${dur(night.awake)}` : '',
  ].filter(Boolean)
  const times = night.manual ? 'entered by hand' : clock && bed && wake ? `bed ${clockOf(bed.minute)}, woke ${clockOf(wake.minute)}` : 'no bed or wake time'
  const lines = [`Night ending ${dmy(rows.day)}: ${times}, asleep ${dur(night.hours)}${stages.length ? ` (${stages.join(', ')})` : ''}.`]

  // The usual night: the 14 nights before, at least 5 known (healthTrendStats' timeOfDaySpread asks for 5 too).
  const before = Array.from({ length: STORY_LIMITS.usualNights }, (_, i) => shiftDay(rows.day, -(i + 1)))
  const clocks = before.map(d => nightClock(rows.sleep, d)).filter((c): c is { bedMs: number; wakeMs: number } => c !== null)
  const hours = nights.filter(n => before.includes(n.date) && n.hours > 0).map(n => n.hours)
  const parts: string[] = []
  const diffs: string[] = []
  if (clocks.length >= STORY_LIMITS.usualMin) {
    const usualBed = clockMean(clocks.map(c => osloMinute(c.bedMs).minute)) as number
    const usualWake = clockMean(clocks.map(c => osloMinute(c.wakeMs).minute)) as number
    parts.push(`bed ${clockOf(usualBed)}`, `wake ${clockOf(usualWake)}`)
    if (bed && wake) diffs.push(laterEarlier(clockDiff(bed.minute, usualBed), 'bed'), laterEarlier(clockDiff(wake.minute, usualWake), 'wake'))
  }
  if (hours.length >= STORY_LIMITS.usualMin) {
    const usualHours = avgOf(hours) as number
    parts.push(`asleep ${dur(usualHours)}`)
    const d = sdur(night.hours - usualHours)
    diffs.push(d === 'no change' ? 'asleep as long as usual' : `${d} asleep`)
  }
  lines.push(parts.length
    ? `Usual (the ${STORY_LIMITS.usualNights} nights before): ${parts.join(', ')}${diffs.length ? ` — ${diffs.join(', ')}` : ''}.`
    : `Usual not known (fewer than ${STORY_LIMITS.usualMin} nights recorded in the ${STORY_LIMITS.usualNights} before).`)
  const previous = nights.find(n => n.date === shiftDay(rows.day, -1))
  if (previous) lines.push(`The night before: ${dur(previous.hours)}.`)
  if (rows.confirmed) lines.push('The owner confirmed this night is complete.')
  return { lines, wake: wake && wake.day === rows.day ? { minute: wake.minute, bed: bed ? clockOf(bed.minute) : null } : null }
}

// ── Body ────────────────────────────────────────────────────────────────────

/** A day's latest value of a metric (healthAggregate's 'latest': the newest recorded_at with a number). */
export function dayLatest(rows: FactRow[], metric: string, day: string): number | null {
  const own = rows.filter(r => r.metric_name === metric && str(r.date) === day && typeof obj(r.value).qty === 'number' && Number.isFinite(obj(r.value).qty))
  if (!own.length) return null
  const sorted = [...own].sort((a, b) => str(a.recorded_at).localeCompare(str(b.recorded_at)))
  return obj(sorted[sorted.length - 1].value).qty as number
}

/** A day's average of a metric (healthAggregate's 'average'). */
export function dayAverage(rows: FactRow[], metric: string, day: string): number | null {
  const qtys = rows.filter(r => r.metric_name === metric && str(r.date) === day).map(r => obj(r.value).qty).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return avgOf(qtys)
}

/** " (the day before X: +D; 7-day average A: +D)" — only the comparisons that exist. */
function compared(value: number, dayBefore: number | null, weekAvg: number | null, unit: string): string {
  const parts: string[] = []
  if (dayBefore !== null) parts.push(`the day before ${grpc(Math.round(dayBefore))}${unit}: ${sgnc(Math.round(value) - Math.round(dayBefore), unit)}`)
  if (weekAvg !== null) parts.push(`7-day average ${grpc(Math.round(weekAvg))}${unit}: ${sgnc(Math.round(value) - Math.round(weekAvg), unit)}`)
  return parts.length ? ` (${parts.join('; ')})` : ''
}

export function bodyFacts(rows: DayRows): string[] | null {
  const lines: string[] = []
  const week = Array.from({ length: 7 }, (_, i) => shiftDay(rows.day, -(i + 1)))
  const prev = shiftDay(rows.day, -1)
  for (const [metric, label, unit] of [['step_count', 'Steps', ''], ['active_energy', 'Active energy', ' kcal']] as const) {
    const sums = dailySums(rows.metrics, metric)
    const value = sums.get(rows.day) ?? 0
    if (!(value > 0)) continue
    const before = (sums.get(prev) ?? 0) > 0 ? (sums.get(prev) as number) : null
    const avg = avgOf(week.map(d => sums.get(d) ?? 0).filter(v => v > 0))
    lines.push(`${label} ${grpc(Math.round(value))}${unit}${compared(value, before, avg, unit)}.`)
  }
  const rhr = dayLatest(rows.metrics, 'resting_heart_rate', rows.day)
  if (rhr !== null) {
    const avg = avgOf(week.map(d => dayLatest(rows.metrics, 'resting_heart_rate', d)).filter((v): v is number => v !== null))
    lines.push(`Resting heart rate ${Math.round(rhr)} bpm${avg === null ? '' : ` (7-day average ${Math.round(avg)} bpm: ${sgnc(Math.round(rhr) - Math.round(avg), ' bpm')})`}.`)
  }
  const hrv = dayAverage(rows.metrics, 'heart_rate_variability', rows.day)
  if (hrv !== null) lines.push(`HRV ${Math.round(hrv)} ms.`)
  // Weight: only on a weigh-in day, the merged series' point (the Diary's useLatestBodyweight: scale first).
  const points = mergeBodyweight(rows.bodyweight, { from: shiftDay(rows.day, -30), to: rows.day })
  const onDay = points.find(p => p.date === rows.day)
  if (onDay) {
    const earlier = points.filter(p => p.date < rows.day)
    const last = earlier[earlier.length - 1]
    const source = BODYWEIGHT_SOURCE_LABEL[onDay.source] ?? onDay.source
    lines.push(`Weight ${r1(onDay.kg)} kg (${dataLine(source, 30)}${last ? `; the weigh-in before: ${r1(last.kg)} kg on ${dmy(last.date)}, ${sgnc(r1(onDay.kg) - r1(last.kg), ' kg')}` : ''}).`)
  }
  return lines.length ? lines : null
}

// ── Food ────────────────────────────────────────────────────────────────────

const SLOT_WORD: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', supplement: 'Supplement' }
/** The meals in the day's order (foodGlance's MEAL_ORDER), then any other slot a row names. */
const SLOT_ORDER = ['breakfast', 'lunch', 'dinner', 'snack', 'supplement']

/** A food line's name as the Diary names it: the library food, else the recipe, else the typed title. */
function dayFoodName(line: FactRow, userId: string): string {
  return ownName(line.ingredient, 'name', userId) || ownName(line.recipe, 'title', userId) || str(line.custom_title) || 'Food'
}

/**
 * A joined row's name, only when the row is the owner's or a shared one (user_id null): the service-role embed has no row
 * level security, so a line pointing at another account's recipe or food never brings its name in (guardian, 13.12.2026).
 */
export function ownName(joined: unknown, key: string, userId: string): string {
  const row = obj(joined)
  return row.user_id === userId || row.user_id === null ? str(row[key]) : ''
}

/** One sitting to be named (breakfast, lunch, dinner or a snack): its key, when, its foods and the dish names in it. */
export interface DayMeal { key: string; slot: string; time: string; foods: string[]; dishes: string[] }

export interface DayFoodFacts { lines: string[]; timeline: TimelineLine[]; hasData: boolean; meals: DayMeal[]; untimed: { key: string; text: string }[] }

export function dayFoodFacts(rows: DayRows, dosesUnreadable: boolean): DayFoodFacts | null {
  const today = rows.food.filter(f => str(f.date) === rows.day)
  // A taken dose's line is the Supplements line's, not a meal's (the Diary's rule).
  const eaten = today.filter(f => !f.supplement_schedule_id).map((f): FactRow & { eaten_time: string | null } => ({ ...f, eaten_time: typeof f.eaten_time === 'string' ? f.eaten_time : null }))
  const slots = [...SLOT_ORDER, ...new Set(eaten.map(f => str(f.meal_slot) || 'snack').filter(s => !SLOT_ORDER.includes(s)))]
  const timeline: TimelineLine[] = []
  const lines: string[] = []
  const meals: DayMeal[] = []
  const untimed: { key: string; text: string }[] = []
  for (const slot of slots) {
    // The Diary's own sittings (mealSittings): one row per sitting, its key the Diary row's key.
    for (const s of mealSittings(slot, eaten.filter(f => (str(f.meal_slot) || 'snack') === slot))) {
      const names: string[] = []
      const foods: string[] = []
      const dishes: string[] = []
      let kcal = 0
      for (const f of s.items) {
        const food = dayFoodName(f, rows.user_id)
        const dish = str(f.meal_group_title)
        const name = dish || food
        if (!names.includes(name)) names.push(name)
        if (!foods.includes(food)) foods.push(food)
        if (dish && !dishes.includes(dish)) dishes.push(dish)
        kcal += num(f.calories)
      }
      const shown = names.slice(0, 8).map(n => quoted(n)).join(', ')
      const text = `${SLOT_WORD[slot] ?? 'Meal'}: ${shown}${names.length > 8 ? ` +${names.length - 8} more` : ''} — ${grpc(Math.round(kcal))} kcal`
      if (NAMED_MEAL_SLOTS.includes(slot)) meals.push({ key: s.key, slot, time: s.time, foods, dishes })
      if (s.time) timeline.push({ minute: Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3, 5)), text, key: s.key })
      else {
        lines.push(`${text} (no time logged).`)
        untimed.push({ key: s.key, text: `${text} (no time logged)` })
      }
    }
  }
  const kcal = today.reduce((a, f) => a + num(f.calories), 0)
  const protein = today.reduce((a, f) => a + num(f.protein_g), 0)
  const t = rows.targets
  const kcalGoal = t && numOrNull(t.calories) !== null && (numOrNull(t.calories) as number) > 0 ? Math.max(0, Math.round(numOrNull(t.calories) as number)) : null
  const proteinGoal = t && numOrNull(t.protein_g) !== null && (numOrNull(t.protein_g) as number) > 0 ? Math.round(numOrNull(t.protein_g) as number) : null
  const waterGoal = t && numOrNull(t.water_ml) !== null && (numOrNull(t.water_ml) as number) > 0 ? numOrNull(t.water_ml) as number : null
  if (today.length) {
    const k = Math.round(kcal), p = Math.round(protein)
    lines.unshift(`Eaten ${grpc(k)} kcal${kcalGoal !== null ? ` of ${grpc(kcalGoal)} kcal (${sgnc(k - kcalGoal, ' kcal')})` : ''}; protein ${grpc(p)} g${proteinGoal !== null ? ` of ${grpc(proteinGoal)} g (${sgnc(p - proteinGoal, ' g')})` : ''}.`)
    const byDay = new Map<string, number>()
    for (const f of rows.food) if (str(f.date) < rows.day && str(f.date) >= shiftDay(rows.day, -7)) byDay.set(str(f.date), (byDay.get(str(f.date)) ?? 0) + num(f.calories))
    const logged = [...byDay.values()].filter(v => v > 0)
    if (logged.length) lines.push(`7-day average ${grpc(Math.round(avgOf(logged) as number))} kcal (on ${logged.length} days with food logged).`)
  }
  const waterMl = rows.water.filter(w => str(w.date) === rows.day).reduce((a, w) => a + num(w.amount_ml), 0)
  if (waterMl > 0) lines.push(`Water ${r1(waterMl / 1000)} L${waterGoal !== null ? ` of ${r1(waterGoal / 1000)} L` : ''}.`)
  let doseData = false
  if (dosesUnreadable) lines.push('Supplements: COULD NOT BE READ.')
  else if (rows.doses.length) {
    // Only a dose the owner acted on counts as something recorded (review, 14.12.2026): a schedule's missed doses are
    // listed, but they alone never make a day worth a story.
    doseData = rows.doses.some(d => d.status === 'taken' || d.status === 'skipped')
    const taken = rows.doses.filter(d => d.status === 'taken').length
    const named = (status: string) => rows.doses.filter(d => d.status === status).slice(0, STORY_LIMITS.titlesMax)
      .map(d => `${quoted(d.title)}${typeof d.dose_time === 'string' && /^\d{2}:\d{2}/.test(d.dose_time) ? ` ${d.dose_time.slice(0, 5)}` : ''}`)
    const skipped = named('skipped'), missed = named('missed')
    const said = `Supplements: ${taken} taken${skipped.length ? `; skipped ${skipped.join(', ')}` : ''}${missed.length ? `; missed ${missed.join(', ')}` : ''}`
    lines.push(`${said}.`)
    untimed.push({ key: 'supplements', text: said })
  }
  const hasData = today.length > 0 || waterMl > 0 || doseData
  return hasData || dosesUnreadable ? { lines, timeline, hasData, meals: meals.slice(0, STORY_LIMITS.mealsMax), untimed } : null
}

// ── Work (My job, 225) ──────────────────────────────────────────────────────

export interface JobLog { where?: 'home' | 'office' | 'leave'; in?: string; out?: string; why?: string }

const WORK_CATEGORIES = ['daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other']
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/
// eslint-disable-next-line no-control-regex -- control characters are exactly what a typed reason may not hold
const DETAIL_CONTROL = /[\u0000-\u001f\u007f-\u009f]/

/**
 * A job day's log from its task's details: items/workLog's workLogOf over categoryDetails' cleanDetails, mirrored here
 * (their copy-able tree is ~26 declarations and one name clash, past what the build script picks), and run beside the
 * original on hostile fixtures by verify-day-story. The details are input: each field through its own allow-list.
 */
export function jobWorkLog(details: unknown): JobLog | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null
  const r = details as FactRow
  if (r.category !== undefined && !WORK_CATEGORIES.includes(r.category as string)) return null
  if (r.category !== undefined && r.category !== 'work') return null
  // No category: Media's when they name a type, Work's when they hold a work key, else Games' (no work fields).
  if (r.category === undefined && ['movie', 'tv', 'cinema'].includes(r.type as string)) return null
  if (r.category === undefined && !['where', 'in', 'out', 'why'].some(k => r[k] !== undefined)) return null
  const log: JobLog = {}
  if (r.where === 'home' || r.where === 'office' || r.where === 'leave') log.where = r.where
  if (typeof r.in === 'string' && HHMM.test(r.in)) log.in = r.in
  if (typeof r.out === 'string' && HHMM.test(r.out)) log.out = r.out
  if (log.where === 'leave' && typeof r.why === 'string' && !/\p{Cf}/u.test(r.why)) {
    const why = r.why.replace(/\s+/g, ' ').trim()
    if (why && why.length <= 100 && !DETAIL_CONTROL.test(why)) log.why = why
  }
  return log.where || log.in || log.out ? log : null
}

const minuteOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

export interface WorkFacts { lines: string[]; timeline: TimelineLine[]; leaveWhy: string | null }

export function workFacts(rows: DayRows): WorkFacts | null {
  const job = rows.job
  if (!job || !job.task) return null
  const task = job.task
  // "Job", never "My job": the story is in the third person, and its check refuses "my".
  const name = `Job ${quoted(job.title)}`
  const log = jobWorkLog(task.details)
  if (log?.where === 'leave') return { lines: [`${name}: On leave.`], timeline: [], leaveWhy: log.why ?? null }
  const status = str(task.status)
  if (status === 'cancelled') {
    return { lines: [task.closed_reason === 'missed' ? `${name}: the work day was not ticked (missed).` : `${name}: the work day was skipped.`], timeline: [], leaveWhy: null }
  }
  if (!log) return { lines: [status === 'done' ? `${name}: ticked done, no times logged.` : `${name}: no times logged.`], timeline: [], leaveWhy: null }
  const place = log.where === 'office' ? 'at the office' : log.where === 'home' ? 'from home' : null
  const span = log.in && log.out && minuteOf(log.out) > minuteOf(log.in) ? dur((minuteOf(log.out) - minuteOf(log.in)) / 60) : null
  const timeline: TimelineLine[] = []
  // The Diary's Work row is `work:<the job's id>` (diaryTimeline).
  const key = `work:${job.id}`
  if (log.in) timeline.push({ minute: minuteOf(log.in), text: `Started work${place ? ` ${place}` : ''} (${name})`, key })
  if (log.out) timeline.push({ minute: minuteOf(log.out), text: `Left work${span ? ` — ${span} at work` : ''}`, key })
  const parts = [log.where === 'office' ? 'the office' : log.where === 'home' ? 'home' : '', log.in ? `in ${log.in}` : '', log.out ? `out ${log.out}` : '', span ? `${span} at work` : ''].filter(Boolean)
  return { lines: [`${name}: ${parts.join(', ')}.`], timeline, leaveWhy: null }
}

// ── Workouts ────────────────────────────────────────────────────────────────

export function workoutFacts(rows: DayRows): { timeline: TimelineLine[]; count: number; sessions: number } {
  const timeline: TimelineLine[] = []
  const range = dayRange(rows.day)
  const startMs = (w: FactRow) => Date.parse(str(w.start_time) || str(w.hevy_created_at))
  const today = rows.training.workouts.filter(w => Number.isFinite(startMs(w)) && osloDay(new Date(startMs(w))) === rows.day)
  const earlier = rows.training.workouts.filter(w => Number.isFinite(startMs(w)) && osloDay(new Date(startMs(w))) < rows.day)
  for (const w of today) {
    // One session at a time, with the weeks before for its "best before" (trainingFacts, the weekly report's own rule).
    const f = trainingFacts({ ...rows.training, workouts: [w, ...earlier] }, range)
    const s = f.sessions[0]
    const end = Date.parse(str(w.end_time))
    const minutes = Number.isFinite(end) ? Math.round((end - startMs(w)) / 60_000) : 0
    const bits = [minutes > 0 ? `${minutes} min` : '', s ? `${s.working_sets} working sets` : '', s && s.volume_kg > 0 ? `${grpc(s.volume_kg)} kg` : ''].filter(Boolean)
    const lift = f.key_lifts[0]
    const liftText = lift ? `; top set ${quoted(lift.exercise)} ${lift.top_set}${lift.change === 'new_best' ? `, a new best (before: ${grpc(lift.best_before_kg ?? 0)} kg)` : lift.change === 'same' ? ', the same as the best before' : lift.change === 'lower' ? `, below the best before (${grpc(lift.best_before_kg ?? 0)} kg)` : ''}` : ''
    timeline.push({ minute: osloMinute(startMs(w)).minute, text: `Workout ${quoted(str(w.title) || 'Workout')} (Hevy)${bits.length ? `: ${bits.join(', ')}` : ''}${liftText}`, key: rowKey('training', w.id) })
  }
  let watch = 0
  for (const w of rows.watch) {
    const start = Date.parse(str(w.start_time))
    if (!Number.isFinite(start) || osloDay(new Date(start)) !== rows.day) continue
    // A Training session's Apple Health row is the session's (the Diary's rule): counted once, as the Hevy workout.
    const linked = { start_time: str(w.start_time) || null, end_time: str(w.end_time) || null, hevy_workout_id: w.hevy_workout_id as string | null | undefined, source_app: typeof w.source_app === 'string' ? w.source_app : null, name: str(w.name) }
    if (isTrainingSessionRow(linked, isStrengthWorkout)) continue
    const end = Date.parse(str(w.end_time))
    const secs = numOrNull(w.duration_seconds)
    const minutes = secs !== null && secs > 0 ? Math.round(secs / 60) : Number.isFinite(end) ? Math.round((end - start) / 60_000) : 0
    const kcal = energyKcal(numOrNull(w.active_energy_kj), w.active_energy_raw)
    const bits = [minutes > 0 ? `${minutes} min` : '', kcal !== null && kcal > 0 ? `${Math.round(kcal)} kcal` : ''].filter(Boolean)
    timeline.push({ minute: osloMinute(start).minute, text: `Workout ${quoted(str(w.name) || 'Workout')} (Apple Health)${bits.length ? `: ${bits.join(', ')}` : ''}`, key: rowKey('workout', w.id) })
    watch += 1
  }
  return { timeline, count: today.length + watch, sessions: today.length }
}

// ── Tasks ───────────────────────────────────────────────────────────────────

/** A closed task's word (diaryTimeline's closedWord): Missed, Skipped (a repeat's day), else Cancelled. */
export function closedWord(t: FactRow): 'missed' | 'skipped' | 'cancelled' {
  if (t.closed_reason === 'missed') return 'missed'
  return t.schedule_block_id && t.occurrence_date ? 'skipped' : 'cancelled'
}

export function dayTaskFacts(rows: DayRows, sessions: number, slotted: ReadonlySet<string> = new Set()): { lines: string[]; timeline: TimelineLine[]; rows: RowRef[] } | null {
  const dayOf = (t: FactRow) => { const ms = Date.parse(str(t.completed_at)); return Number.isFinite(ms) ? osloMinute(ms) : null }
  // The job's day is the Work line; a session's task is its workout (the Diary shows each once).
  const isJobTask = (t: FactRow) => !!rows.job && t.schedule_block_id === rows.job.id
  const counted = rows.tasks.filter(t => !isJobTask(t))
  const onDay = counted.filter(t => dayOf(t)?.day === rows.day)
  const done = onDay.filter(t => t.status === 'done' && !(sessions > 0 && t.source_type === 'training_session'))
  const closed = onDay.filter(t => t.status === 'cancelled')
  if (!done.length && !closed.length) return null
  // A task done in its slot is told once, at the slot (`Done as planned`), as the Diary shows it.
  const timeline: TimelineLine[] = done.filter(t => !slotted.has(str(t.id))).slice(0, STORY_LIMITS.titlesMax)
    .map(t => ({ minute: (dayOf(t) as { minute: number }).minute, text: `Task done: ${quoted(t.title)}`, key: rowKey('task', t.id) }))
  const week = Array.from({ length: 7 }, (_, i) => shiftDay(rows.day, -(i + 1)))
  const perDay = week.map(d => counted.filter(t => t.status === 'done' && dayOf(t)?.day === d).length)
  const names = (word: string) => {
    const list = closed.filter(t => closedWord(t) === word)
    return list.length ? `${list.slice(0, STORY_LIMITS.titlesMax).map(t => quoted(t.title)).join(', ')}${list.length > STORY_LIMITS.titlesMax ? ` +${list.length - STORY_LIMITS.titlesMax} more` : ''}` : 'none'
  }
  // The closed ones are Diary rows too (`closed:<id>`), for the owner's words to be placed on.
  const refs = closed.slice(0, STORY_LIMITS.titlesMax).flatMap(t => {
    const key = rowKey('closed', t.id)
    return key ? [{ key, text: `${closedWord(t) === 'missed' ? 'Missed' : closedWord(t) === 'skipped' ? 'Skipped' : 'Cancelled'}: ${quoted(t.title)}` }] : []
  })
  const lines = [
    `Done ${done.length} (7-day average ${grpc(r1(avgOf(perDay) as number))})${done.length > STORY_LIMITS.titlesMax ? `; +${done.length - STORY_LIMITS.titlesMax} more done not in the timeline` : ''}.`,
    `Missed: ${names('missed')}. Skipped: ${names('skipped')}. Cancelled: ${names('cancelled')}.`,
  ]
  return { lines, timeline, rows: refs }
}

// ── The day's slots (time_blocks) ───────────────────────────────────────────

/**
 * The day's timed slots (review, 14.12.2026: "add the day's done calendar events"): a slot whose task is done is "Done as
 * planned" at its start (its task is then not told again). Left out: a slot with no task (a calendar entry: planned, not
 * proof it happened — and an iPhone calendar the owner unticked can only be told from 220's tables, which the `claude`
 * function never names, verify-db-icloud-import), the job's slot, a training session's slot (its workout tells it) and a
 * slot whose task is not done. At most `titlesMax`.
 */
export function blockFacts(rows: DayRows, sessions: number): { timeline: TimelineLine[]; slotted: Set<string> } {
  const timeline: TimelineLine[] = []
  const slotted = new Set<string>()
  for (const b of rows.blocks) {
    if (str(b.date) !== rows.day || typeof b.start_time !== 'string' || !/^\d{2}:\d{2}/.test(b.start_time)) continue
    if (!b.task_id || (rows.job && b.schedule_block_id === rows.job.id)) continue
    const task = obj(b.task)
    // The service role reads without row level security: a joined task is the owner's own or it is not used.
    const own = task.user_id === undefined || task.user_id === rows.user_id
    if (!own) continue
    const [h, m] = [Number(b.start_time.slice(0, 2)), Number(b.start_time.slice(3, 5))]
    if (!(h < 24 && m < 60)) continue
    if (task.status !== 'done') continue
    slotted.add(str(b.task_id))
    if (sessions > 0 && task.source_type === 'training_session') continue
    if (timeline.length < STORY_LIMITS.titlesMax) timeline.push({ minute: h * 60 + m, text: `Done as planned: ${quoted(b.title)}`, key: rowKey('planned', b.id) })
  }
  return { timeline, slotted }
}

/** The evening's bed time: the start of the night that ends the next day (already read). Same day → the timeline; after
 *  midnight → a line of its own. Null when that night has no timed sessions (or is entered by hand). */
export function bedtimeFacts(rows: DayRows): { timeline: TimelineLine | null; line: string | null } {
  const next = nightClock(rows.sleep, shiftDay(rows.day, 1))
  if (!next) return { timeline: null, line: null }
  const bed = osloMinute(next.bedMs)
  if (bed.day === rows.day) return { timeline: { minute: bed.minute, text: 'Went to bed' }, line: null }
  if (bed.day === shiftDay(rows.day, 1) && bed.minute < 6 * 60) return { timeline: null, line: `Went to bed after midnight, at ${clockOf(bed.minute)}.` }
  return { timeline: null, line: null }
}

// ── Free time ───────────────────────────────────────────────────────────────

export function freeTimeFacts(rows: DayRows): { lines: string[]; timeline: TimelineLine[]; rows: RowRef[] } | null {
  const timeline: TimelineLine[] = []
  // A bulk Trakt load (hundreds of watches on one day) is cut at `titlesMax`, said as "+N more" (guardian, 13.12.2026).
  let watchesLeft = 0
  for (const w of rows.watches) {
    const ms = Date.parse(str(w.watched_at))
    if (!Number.isFinite(ms)) continue
    const at = osloMinute(ms)
    if (at.day !== rows.day) continue
    if (timeline.length >= STORY_LIMITS.titlesMax) { watchesLeft += 1; continue }
    if (w.kind === 'movie') {
      timeline.push({ minute: at.minute, text: `Watched the film ${quoted(str(obj(obj(w.movie).movie).title) || 'a film')}` })
    } else {
      const s = numOrNull(w.season_number), e = numOrNull(w.episode_number)
      const code = s !== null && e !== null && Number.isInteger(s) && Number.isInteger(e) && s >= 0 && e >= 0 && s < 1000 && e < 10000 ? ` S${s}E${e}` : ''
      timeline.push({ minute: at.minute, text: `Watched ${quoted(str(obj(w.tv_series).title) || 'a show')}${code}` })
    }
  }
  const lines: string[] = watchesLeft > 0 ? [`+${watchesLeft} more watched that day, not listed.`] : []
  const refs: RowRef[] = []
  const titles = new Map(rows.books.map(b => [str(b.id), str(b.title)]))
  const perBook = new Map<string, number>()
  for (const e of rows.reading) {
    const ms = Date.parse(str(e.started_at))
    if (!Number.isFinite(ms) || osloDay(new Date(ms)) !== rows.day) continue
    const secs = num(e.duration_seconds)
    if (secs > 0 && secs < 86_400) perBook.set(str(e.book_id), (perBook.get(str(e.book_id)) ?? 0) + secs)
  }
  for (const [book, secs] of [...perBook.entries()].sort((a, b) => b[1] - a[1]).slice(0, STORY_LIMITS.titlesMax)) {
    const minutes = Math.round(secs / 60)
    if (minutes < 1) continue
    const said = `Read ${quoted(titles.get(book) || 'a book')} for ${dur(minutes / 60)}`
    lines.push(`${said}.`)
    const key = rowKey('reading', book)
    if (key) refs.push({ key, text: said })
  }
  if (rows.game) {
    const ms = Date.parse(str(rows.game.last_played_at))
    if (Number.isFinite(ms) && osloDay(new Date(ms)) === rows.day) {
      lines.push(`Last game played that day: ${quoted(rows.game.title)}.`)
      refs.push({ key: 'game:last', text: `Played ${quoted(rows.game.title)}` })
    }
  }
  return timeline.length || lines.length ? { lines, timeline, rows: refs } : null
}

// ── Check your day (224) ────────────────────────────────────────────────────

/** Each check in fixed words (code's, never the row's), and each answer. */
export const CHECK_WORDS: Record<string, string> = {
  sleep_missing: 'No sleep recorded', sleep_cut: 'Sleep may be incomplete', sleep_odd: 'Sleep length looked unusual',
  work_where: 'Work place not logged', work_times: 'Work times not logged', training_open: 'Planned training with no workout logged',
  dose_open: 'A supplement dose not marked', food_none: 'No food logged',
}
export const ANSWER_WORDS: Record<string, string> = { fine: 'Fine', not_tracked: 'Not tracked', unknown: 'Not sure' }

export function checkFacts(rows: DayRows): { lines: string[]; notes: string[] } {
  const lines: string[] = [], notes: string[] = []
  for (const c of rows.checks) {
    const what = CHECK_WORDS[str(c.check_code)]
    const answer = ANSWER_WORDS[str(c.answer)]
    if (!what || !answer) continue
    if (!lines.includes(`${what}: answered ${answer}.`)) lines.push(`${what}: answered ${answer}.`)
    if (typeof c.note === 'string' && c.note.trim()) notes.push(`[${what}] ${dataLine(c.note, STORY_LIMITS.noteMax)}`)
  }
  return { lines, notes }
}

// ── The whole day, and the text the model reads ─────────────────────────────

/** A line of the timeline; `key` is the Diary row it is (diaryTimeline's keys), when the owner's words may be placed on it. */
export interface TimelineLine { minute: number; text: string; key?: string | null }

/** A Diary row the owner's words may be placed on: its key (the Diary's) and what it is, as code wrote it. */
export interface RowRef { key: string; text: string }

/** A row's key from a kind and an id the database gave: only a plain token id (a uuid, Hevy's id), else no key. */
export function rowKey(kind: string, id: unknown): string | null {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? `${kind}:${id}` : null
}

export interface DayFacts {
  day: string
  synced: boolean
  /** In time order (code's): each line built by code, its titles escaped and quoted; at most `timelineMax` (the saved
   *  facts stay inside 226's 64 KB check). */
  timeline: TimelineLine[]
  /** Timeline lines of the day left out of `timeline`. */
  timeline_more: number
  sleep: string[] | null
  body: string[] | null
  food: string[] | null
  work: string[] | null
  tasks: string[] | null
  free_time: string[] | null
  check_answers: string[]
  /** The owner's Diary words, one escaped line (cut); null when none. */
  owner_words: string | null
  /** The notes the owner typed on the checks and an On leave reason, each one escaped line. */
  owner_notes: string[]
  /** Which kinds had data (the thin-day rule: sleep, body, food, work, workouts, tasks, free_time). */
  kinds: string[]
  /** The day's sittings to be named (breakfast, lunch, dinner, snacks), by the Diary's row keys. */
  meals: DayMeal[]
  /** The Diary rows the owner's words may be placed on (sent only when there are words). */
  rows: RowRef[]
  /** Sections whose read failed. */
  unreadable: string[]
}

export function dayFacts(rows: DayRows, unreadable: readonly string[] = []): DayFacts {
  const bad = (name: string) => unreadable.includes(name)
  const sleep = bad('sleep') ? null : sleepFacts(rows)
  const body = bad('body') ? null : bodyFacts(rows)
  const food = bad('food') ? null : dayFoodFacts(rows, bad('supplements'))
  const work = bad('work') ? null : workFacts(rows)
  const workouts = bad('workouts') ? { timeline: [], count: 0, sessions: 0 } : workoutFacts(rows)
  const blocks = bad('tasks') ? { timeline: [], slotted: new Set<string>() } : blockFacts(rows, workouts.sessions)
  const tasks = bad('tasks') ? null : dayTaskFacts(rows, workouts.sessions, blocks.slotted)
  const bedtime = bad('sleep') ? { timeline: null, line: null } : bedtimeFacts(rows)
  const free = bad('free_time') ? null : freeTimeFacts(rows)
  const checks = bad('checks') ? { lines: [], notes: [] } : checkFacts(rows)
  const all: TimelineLine[] = [
    ...(sleep?.wake ? [{ minute: sleep.wake.minute, text: `Woke up${sleep.wake.bed ? ` (bed ${sleep.wake.bed})` : ''}`, key: 'sleep' }] : []),
    ...(food?.timeline ?? []), ...(work?.timeline ?? []), ...workouts.timeline, ...blocks.timeline, ...(tasks?.timeline ?? []), ...(free?.timeline ?? []),
    ...(bedtime.timeline ? [bedtime.timeline] : []),
  ]
    // The time order is code's: by Oslo minute, then by the order the sections are built in (stable sort).
    .sort((a, b) => a.minute - b.minute)
  const timeline = all.slice(0, STORY_LIMITS.timelineMax)
  const words = typeof rows.words === 'string' && rows.words.trim() ? dataLine(rows.words, STORY_LIMITS.wordsMax) : null
  const notes = [...(work?.leaveWhy ? [`[Work · On leave] ${dataLine(work.leaveWhy, STORY_LIMITS.noteMax)}`] : []), ...checks.notes].slice(0, STORY_LIMITS.notesMax)
  // The rows the owner's words may be placed on: every keyed line once, in the day's order, then the day-long rows.
  const rowRefs: RowRef[] = []
  const seen = new Set<string>()
  const addRow = (key: string | null | undefined, text: string) => {
    if (!key || seen.has(key) || rowRefs.length >= STORY_LIMITS.rowsMax) return
    seen.add(key)
    rowRefs.push({ key, text })
  }
  for (const l of all) addRow(l.key, `${clockOf(l.minute)} ${l.text}`)
  if (sleep && !sleep.wake) addRow('sleep', 'Sleep (no wake time)')
  for (const u of food?.untimed ?? []) addRow(u.key, u.text)
  for (const r of [...(tasks?.rows ?? []), ...(free?.rows ?? [])]) addRow(r.key, r.text)
  if (body?.some(l => /^(Steps|Active energy|Resting heart rate|HRV) /.test(l))) addRow('health', 'Health numbers (steps, energy, heart)')
  if (body?.some(l => l.startsWith('Weight '))) addRow('weight', 'Weighed')
  const kinds = [
    sleep ? 'sleep' : '', body ? 'body' : '', food?.hasData ? 'food' : '', work ? 'work' : '', workouts.count > 0 ? 'workouts' : '',
    tasks ? 'tasks' : '', free ? 'free_time' : '',
  ].filter(Boolean)
  return {
    day: rows.day, synced: rows.synced, timeline, timeline_more: all.length - timeline.length,
    sleep: sleep || bedtime.line ? [...(sleep?.lines ?? []), ...(bedtime.line ? [bedtime.line] : [])] : null, body, food: food && food.lines.length ? food.lines : null, work: work?.lines ?? null,
    tasks: tasks?.lines ?? null, free_time: free && free.lines.length ? free.lines : null,
    check_answers: checks.lines, owner_words: words, owner_notes: notes, kinds, meals: food?.meals ?? [], rows: rowRefs, unreadable: [...unreadable].sort(),
  }
}

/** The kinds that are something the owner did; sleep and the body's numbers are background (review, 14.12.2026). */
export const ACTIVE_KINDS: readonly string[] = ['food', 'work', 'workouts', 'tasks', 'free_time']

/**
 * Whether the day gets a story: the owner's own Diary words, or 3 kinds of things recorded of which at least one is
 * active (owner, 13.12.2026: "Skip it, offer "Write anyway""; the active-kind rule is the review's, 14.12.2026: a night,
 * the steps and a dose schedule are a watch on the wrist, not a day to tell).
 */
export function enoughForStory(f: DayFacts): boolean {
  return !!f.owner_words || (f.kinds.length >= STORY_LIMITS.minSections && f.kinds.some(k => ACTIVE_KINDS.includes(k)))
}

/** A short day (Write anyway, a thin day, or a short timeline): saved as `facts.short`, so a rewrite of it is written
 *  anyway (the card's Rewrite sends `anyway`). */
export function shortDay(f: DayFacts, anyway: boolean): boolean {
  return anyway || !enoughForStory(f) || f.timeline.length + f.timeline_more < STORY_LIMITS.shortTimeline
}

/** "Saturday 12.12.2026". */
export function dayHeading(day: string): string {
  return `${OSLO_WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${dmy(day)}`
}

/** A sitting to be named, as the model reads it: its key, the meal and time, then its foods (quoted) and dish names. */
export function mealLine(m: DayMeal): string {
  const foods = m.foods.slice(0, STORY_LIMITS.foodsMax).map(n => quoted(n, 60)).join(', ')
  const more = m.foods.length > STORY_LIMITS.foodsMax ? ` +${m.foods.length - STORY_LIMITS.foodsMax} more` : ''
  const dishes = m.dishes.length ? `; dish ${m.dishes.slice(0, 3).map(n => quoted(n, 60)).join(', ')}` : ''
  return `${m.key} | ${SLOT_WORD[m.slot] ?? 'Meal'}${m.time ? ` ${m.time}` : ''}: ${foods}${more}${dishes}`
}

/** The keys a section of the sent text lists (`<key> | …` lines of `<meals>` or `<rows>`): the answer's check reads them
 *  back from the exact text the model read, so a key it names must be one code sent. A cut text keeps the lines it has. */
export function sentKeys(sentText: string, tag: 'meals' | 'rows'): Set<string> {
  const open = sentText.indexOf(`\n<${tag}>\n`)
  if (open < 0) return new Set()
  const close = sentText.indexOf(`\n</${tag}>`, open)
  const body = sentText.slice(open + tag.length + 4, close < 0 ? undefined : close)
  const keys = new Set<string>()
  for (const line of body.split('\n')) {
    const m = /^([a-z]+(?::[A-Za-z0-9_-]{1,64})?(?::\d{2}:\d{2})?) \| /.exec(line)
    if (m) keys.add(m[1])
  }
  return keys
}

/** The line a thin day's meals-only request ends with (the lead's wiring round, 14.12.2026: the owner wants meal names
 *  on Food every day): the model names the meals and writes nothing else; readDayAnswer then takes no notes or
 *  placements. */
export const MEALS_ONLY_TAG = '<only_meals>Little else was recorded: answer with "meals" only, no notes and no placements.</only_meals>'

/**
 * A thin day with eaten meals: too little for notes, but its meals still get names. The text holds only the day and its
 * sittings — no timeline, no body, no owner's words (none were written, or the day would not be thin) — and the
 * meals-only line, so the request stays small.
 */
export function mealsOnlyText(f: DayFacts): string {
  return [`<day>${dayHeading(f.day)}</day>`, '<meals>', ...f.meals.map(mealLine), '</meals>', MEALS_ONLY_TAG].join('\n')
}

/** Whether a thin day still asks for its meals' names: not Write anyway, too little for notes, eaten sittings, food read. */
export function mealsOnlyDay(f: DayFacts, anyway: boolean): boolean {
  return !anyway && !enoughForStory(f) && f.meals.length > 0 && !f.unreadable.includes('food')
}

/**
 * The text the model reads. Every line is code's; the free texts in it are escaped. Capped at `textMax` characters: the
 * timeline is cut first (from its end, saying "+N more"), then the rows to place words on, then the owner's notes.
 */
export function dayFactsText(f: DayFacts): string {
  const build = (timeline: TimelineLine[], cut: number, notes: string[], rows: RowRef[]) => {
    const out: string[] = [`<day>${dayHeading(f.day)}</day>`, `<sync>${f.synced ? 'Health synced after the day ended.' : 'Health data may be incomplete: the phone had not synced after midnight.'}</sync>`]
    const section = (name: string, lines: string[] | null, unreadable = f.unreadable.includes(name)) => {
      out.push(`<${name}>`, ...(unreadable ? ['COULD NOT BE READ'] : lines && lines.length ? lines : ['NOTHING RECORDED']), `</${name}>`)
    }
    const tl = timeline.map(l => `${clockOf(l.minute)} ${l.text}`)
    section('timeline', cut > 0 ? [...tl, `+${cut} more in the day, not listed`] : tl, false)
    section('sleep', f.sleep)
    section('body', f.body)
    section('food', f.food)
    // The sittings to name (the Diary's row keys), and nothing else: an unreadable food section names none.
    section('meals', f.meals.map(mealLine), f.unreadable.includes('food'))
    section('work', f.work)
    section('tasks', f.tasks)
    section('free_time', f.free_time)
    section('check_answers', f.check_answers, f.unreadable.includes('checks'))
    out.push('<owner_words>', f.unreadable.includes('words') ? 'COULD NOT BE READ' : f.owner_words ?? 'NOTHING RECORDED', '</owner_words>')
    out.push('<owner_notes>', ...(notes.length ? notes : ['NOTHING RECORDED']), '</owner_notes>')
    // The rows the owner's words may be placed on: only when there are words to place.
    if (f.owner_words) section('rows', rows.map(r => `${r.key} | ${r.text}`), false)
    return out.join('\n')
  }
  let timeline = f.timeline.slice(0, STORY_LIMITS.timelineMax)
  let cut = f.timeline_more + f.timeline.length - timeline.length
  let notes = f.owner_notes
  let rows = f.rows
  let text = build(timeline, cut, notes, rows)
  while (text.length > STORY_LIMITS.textMax && timeline.length > 10) {
    timeline = timeline.slice(0, -5)
    cut = f.timeline_more + f.timeline.length - timeline.length
    text = build(timeline, cut, notes, rows)
  }
  while (text.length > STORY_LIMITS.textMax && rows.length > 10) {
    rows = rows.slice(0, -5)
    text = build(timeline, cut, notes, rows)
  }
  while (text.length > STORY_LIMITS.textMax && notes.length > 0) {
    notes = notes.slice(0, -1)
    text = build(timeline, cut, notes, rows)
  }
  // The last wall (a day of hundreds of titles): cut at a line. Every free text in it is escaped, so a cut can never
  // leave a tag a title opened; the cost wall holds.
  if (text.length > STORY_LIMITS.textMax) text = `${text.slice(0, text.lastIndexOf('\n', STORY_LIMITS.textMax - 40))}\n+ the rest was cut (too long)`
  return text
}
