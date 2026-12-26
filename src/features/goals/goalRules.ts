// Goals' rules — pure (scripts/verify-goals.cjs): the kinds, how each figure is written, and whether a goal is on
// track. The figures themselves come from the database (`goals_progress`, 255), counted as the page that owns each
// one counts it; nothing here counts anything again.
//
// "On track" is plain arithmetic: where an even pace would have you at the end of today, against where you are. No
// score over all goals, no praise and no blame (docs/decisions.md: no composite scores).
import { num, withUnit } from '../../shared/utils/number'
import { formatDurationMinutes } from '../../shared/utils/formatDuration'

export type GoalKind = 'books' | 'reading' | 'workouts' | 'films' | 'episodes' | 'games' | 'steps' | 'sleep' | 'distance' | 'weight' | 'own'

export interface KindSpec {
  label: string
  /** Where its figure comes from, for the form. */
  from: string
  /** `count`: adds up over the year. `average`: a day's or a night's mean. `weight`: the way to a goal weight. */
  counts: 'sum' | 'average' | 'weight'
  /** The target's bounds and decimals: the same as 255's check. */
  min: number
  max: number
  decimals: number
  /** − and + in the form, and where the first tap of an empty target goes. */
  step: number
  first: number
  unit?: string
}

const WHOLE = { counts: 'sum', min: 1, max: 100_000, decimals: 0 } as const

/** In the order the form offers them. */
export const GOAL_KINDS: Record<GoalKind, KindSpec> = {
  books:    { ...WHOLE, label: 'Books finished', from: 'Books, by their finish date', step: 1, first: 12 },
  reading:  { ...WHOLE, label: 'Hours read', from: 'The Kobo’s reading time', max: 5000, step: 10, first: 100, unit: 'h' },
  workouts: { ...WHOLE, label: 'Workouts', from: 'Your Hevy workouts', step: 10, first: 150 },
  films:    { ...WHOLE, label: 'Films watched', from: 'Media, each film once', step: 5, first: 50 },
  episodes: { ...WHOLE, label: 'Episodes watched', from: 'Media, each episode once', step: 10, first: 200 },
  games:    { ...WHOLE, label: 'Games finished', from: 'Games marked Completed, by their finish date', step: 1, first: 12 },
  steps:    { counts: 'average', label: 'Steps a day', from: 'Apple Health, the average of the year’s days', min: 100, max: 100_000, decimals: 0, step: 500, first: 8000 },
  sleep:    { counts: 'average', label: 'Sleep a night', from: 'Apple Health, the average of the year’s nights', min: 1, max: 16, decimals: 2, step: 0.25, first: 7.5, unit: 'h' },
  distance: { ...WHOLE, label: 'On foot', from: 'Apple Health, walked and run', step: 50, first: 1000, unit: 'km' },
  // The goal weight is Health's own (GOAL_LIMITS.goalWeightKg), never a second one.
  weight:   { counts: 'weight', label: 'Weight', from: 'Health’s goal weight: changed here, it changes there', min: 25, max: 300, decimals: 1, step: 0.5, first: 75, unit: 'kg' },
  own:      { ...WHOLE, label: 'Your own goal', from: 'You count it yourself with +', step: 1, first: 10 },
}
export const KIND_ORDER = Object.keys(GOAL_KINDS) as GoalKind[]
export const isGoalKind = (k: unknown): k is GoalKind => typeof k === 'string' && Object.hasOwn(GOAL_KINDS, k)

export const OWN_GOALS_MAX = 20
export const TITLE_MAX = 80
/** A weight change smaller than this is a normal day-to-day swing: Health's own number (bodyGoal.GOAL_NOISE.weight). */
export const WEIGHT_SWING_KG = 0.3

export interface GoalFigures {
  year: number
  kind: GoalKind
  title: string | null
  target: number | null
  value: number | null
  start_value: number | null
  start_day: string | null
}

export const goalName = (g: Pick<GoalFigures, 'kind' | 'title'>): string => (g.kind === 'own' && g.title) || GOAL_KINDS[g.kind].label

// ── How it is written ────────────────────────────────────────────────────────

/** A figure as its own page writes it: Books' "41h 20m", Health's "8 214", "7h 12m" and "412.3", the scale's "80.4". */
function amount(kind: GoalKind, n: number): string {
  if (kind === 'reading' || kind === 'sleep') return formatDurationMinutes(n * 60)
  if (kind === 'distance' || kind === 'weight') return num(n, 1)
  return num(Math.round(n))
}

/** The figure, and what it is measured against with its word: "9" of "12", "412.3" of "1 000 km", "7h 12m" of "7h 30m", "80.4" → "78 kg". */
export function goalFigure(g: GoalFigures): { now: string; word: string; aim: string } {
  const now = g.value == null ? '—' : amount(g.kind, g.value)
  if (g.target == null) return { now, word: '', aim: g.kind === 'weight' && g.value != null ? 'kg' : '' }
  const aim = g.kind === 'distance' ? withUnit(num(g.target), 'km') : g.kind === 'weight' ? withUnit(num(g.target, { max: 1 }), 'kg') : amount(g.kind, g.target)
  return { now, word: g.kind === 'weight' ? '→' : 'of', aim }
}

/** All of it in words, for a screen reader: "Books finished: 9 of 12, 3 behind". */
export function goalSentence(g: GoalFigures, at: Standing): string {
  const { now, word, aim } = goalFigure(g)
  return `${goalName(g)}: ${[now === '—' ? 'nothing yet' : now, word === '→' ? 'to' : word, aim].filter(Boolean).join(' ')}, ${at.words}`
}

/** How far ahead, behind, above or below: whole steps, in the kind's unit ("3", "4h", "12 km", "18m", "0.6 kg"). */
function gap(kind: GoalKind, n: number): string {
  if (kind === 'weight') return withUnit(num(n, 1), 'kg')
  if (kind === 'sleep') return formatDurationMinutes(n * 60)
  const whole = num(Math.floor(n + 1e-9))
  return kind === 'reading' ? `${whole}h` : kind === 'distance' ? withUnit(whole, 'km') : whole
}

// ── On track ─────────────────────────────────────────────────────────────────

const dayNumber = (day: string) => { const [y, m, d] = day.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5) }

/** How much of the way from `first` to the end of its year is behind you at the end of `today` (0–1). */
export function timeGone(first: string, today: string): number {
  const last = `${first.slice(0, 4)}-12-31`
  if (today < first) return 0
  return today >= last ? 1 : (dayNumber(today) - dayNumber(first) + 1) / (dayNumber(last) - dayNumber(first) + 1)
}

/** `short`: the year ended below it. `none`: nothing to compare yet. */
export type GoalState = 'before' | 'done' | 'ahead' | 'on' | 'behind' | 'above' | 'below' | 'short' | 'none'
export interface Standing {
  state: GoalState
  words: string
  /** The bar (0–1). */
  share: number
  /** Where an even pace stands today, on the same bar; null where there is no pace (an average, a year not running). */
  mark: number | null
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))

export function standing(g: GoalFigures, today: string): Standing {
  const running = Number(today.slice(0, 4))
  const { counts } = GOAL_KINDS[g.kind]
  if (g.target == null) return { state: 'none', words: 'no goal weight set', share: 0, mark: null }
  if (g.year > running) return { state: 'before', words: `starts 01.01.${g.year}`, share: counts === 'sum' ? clamp((g.value ?? 0) / g.target) : 0, mark: null }
  if (g.value == null) return { state: 'none', words: g.year === running ? 'no data yet' : 'no data', share: 0, mark: null }
  const over = g.year < running
  if (counts === 'average') return against(g.kind, g.value, g.target)
  return counts === 'weight' ? weightStanding(g, g.value, g.target, today, over) : sumStanding(g.kind, g.value, g.target, timeGone(`${g.year}-01-01`, today), over, g.year)
}

/** Above or below a figure that has no pace: an average so far, or a weight to hold. */
function against(kind: GoalKind, value: number, target: number): Standing {
  // To what the screen can say: a whole step, a whole minute, 0.1 kg.
  const to = kind === 'sleep' ? 60 : kind === 'weight' ? 10 : 1
  const off = Math.round((value - target) * to) / to
  if (off === 0) return { state: 'on', words: 'on target', share: 1, mark: null }
  return { state: off > 0 ? 'above' : 'below', words: `${gap(kind, Math.abs(off))} ${off > 0 ? 'above' : 'below'}`, share: clamp(value / target), mark: null }
}

function sumStanding(kind: GoalKind, value: number, target: number, gone: number, over: boolean, year: number): Standing {
  const share = clamp(value / target), mark = over ? null : gone
  if (value >= target) return { state: 'done', words: 'done', share, mark }
  // What is left, never rounded down to nothing.
  if (over) return { state: 'short', words: `${gap(kind, Math.max(1, Math.ceil(target - value - 1e-9)))} short`, share, mark }
  // Within one step is on track: one book, or one day's share where a day holds more than one (5 km, 3 episodes).
  const off = value - target * gone, step = Math.max(1, target / daysIn(year))
  if (Math.abs(off) < step - 1e-9) return { state: 'on', words: 'on track', share, mark }
  return off > 0 ? { state: 'ahead', words: `${gap(kind, off)} ahead`, share, mark } : { state: 'behind', words: `${gap(kind, -off)} behind`, share, mark }
}
const daysIn = (year: number) => dayNumber(`${year + 1}-01-01`) - dayNumber(`${year}-01-01`)

/** From the year's first weigh-in to the goal weight by 31.12., down or up. */
function weightStanding(g: GoalFigures, value: number, target: number, today: string, over: boolean): Standing {
  const start = g.start_value ?? value, way = target - start
  // Already there at the year's first weigh-in: the goal is to stay.
  if (Math.abs(way) < WEIGHT_SWING_KG) {
    return Math.abs(value - target) < WEIGHT_SWING_KG ? { state: 'on', words: 'on target', share: 1, mark: null } : against('weight', value, target)
  }
  const walked = (value - start) / way, share = clamp(walked)
  const mark = over ? null : timeGone(g.start_day ?? `${g.year}-01-01`, today)
  if (walked >= 1) return { state: 'done', words: 'done', share, mark }
  if (mark == null) return { state: 'short', words: `${gap('weight', Math.abs(target - value))} short`, share, mark }
  const off = (walked - mark) * Math.abs(way)
  if (Math.abs(off) < WEIGHT_SWING_KG) return { state: 'on', words: 'on track', share, mark }
  return { state: off > 0 ? 'ahead' : 'behind', words: `${gap('weight', Math.abs(off))} ${off > 0 ? 'ahead' : 'behind'}`, share, mark }
}

// ── The list ─────────────────────────────────────────────────────────────────

/** The kinds a year has no goal of yet; an own goal can always be added, up to 20. */
export function kindsLeft(goals: readonly Pick<GoalFigures, 'kind'>[]): GoalKind[] {
  const used = new Set(goals.map(g => g.kind))
  const own = goals.filter(g => g.kind === 'own').length
  return KIND_ORDER.filter(k => (k === 'own' ? own < OWN_GOALS_MAX : !used.has(k)))
}

export const nextPlace = (goals: readonly { sort_order: number }[]): number => goals.reduce((n, g) => Math.max(n, g.sort_order), 0) + 1

const fold = (s: string | null) => (s ?? '').trim().toLowerCase()

/** `from`'s goals as new ones of `year`: the same targets, counted from zero; what the year already has is left out. */
export function copyGoals<T extends { kind: GoalKind; title: string | null; target: number | null; sort_order: number }>(from: readonly T[], have: readonly T[], year: number) {
  const kinds = new Set(have.map(g => g.kind)), titles = new Set(have.filter(g => g.kind === 'own').map(g => fold(g.title)))
  let own = have.filter(g => g.kind === 'own').length, place = nextPlace(have)
  return from.flatMap(g => {
    if (g.kind === 'own' ? own >= OWN_GOALS_MAX || titles.has(fold(g.title)) : kinds.has(g.kind)) return []
    if (g.kind === 'own') { own++; titles.add(fold(g.title)) }
    return [{ year, kind: g.kind, title: g.title, target: g.kind === 'weight' ? null : g.target, sort_order: place++ }]
  })
}

// ── When the next year shows ─────────────────────────────────────────────────

/** From 01.12. the page offers the next year's goals. */
export const offersNextYear = (today: string): boolean => today.slice(5) >= '12-01'
/** The last seven days of December: Home may show the next year's goals. */
export const inLastWeek = (today: string): boolean => today.slice(5) >= '12-25'

/** What Home shows: the running year's goals; in the last week of December, when it has none, the next year's. */
export function homeGoals<T>(today: string, running: readonly T[], next: readonly T[]): { year: number; goals: readonly T[] } | null {
  const year = Number(today.slice(0, 4))
  if (running.length) return { year, goals: running }
  return inLastWeek(today) && next.length ? { year: year + 1, goals: next } : null
}

/** What is wrong with a target as typed, in words; null when it can be saved. */
export function targetProblem(kind: GoalKind, target: number | null): string | null {
  const { min, max, decimals, unit } = GOAL_KINDS[kind]
  if (target == null || target === 0) return kind === 'weight' ? 'Give it a weight' : 'Give it a target'
  const bad = !Number.isFinite(target) || target < min || target > max || Math.abs(target * 10 ** decimals - Math.round(target * 10 ** decimals)) > 1e-6
  return bad ? `${num(min)}–${num(max)}${unit ? `\u00a0${unit}` : ''}${decimals ? '' : ', whole numbers'}` : null
}
