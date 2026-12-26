// Personal → Month: one short line per kind under each date (owner, 25.11.2026:
// "Bigger calendar. Text under dates about the insight. I want to see overview
// on my month."; "Also some checkbox to hide or show categories."). Pure: each
// line is worked out from its feature's own reads and rules — the task states
// from taskRules (calendarTaskCounts), the training words from Training's
// sessionState, the watches from the year review, the money from Shop's Stats —
// and nothing is stored. scripts/verify-month-lines.cjs runs it.
//
// Names, with an emoji in front (owner, 11.12.2026: "only dots is not helpful, small emojis please and better
// naming. a training stays there and shows as "planned". what is planned? no one knows before clicking. Its
// training. 1 film is not a good one neither. 1? you dont need to show count of watched movie. write the name there
// with emoji. if its a series; then show series name and S2E11 like this."): each line names its first thing and
// says "+N" for the rest (the owner's choice "First name + count": "📺 Severance S2E11 +2"); the day's button reads
// every name.

import { amountWords } from '../shop/components/shopFormat'
import { add, minus, ZERO, type Amount } from '../shop/ownModel'
import { SESSION_LABEL, doneWord, shiftShort, type SessionState } from '../training/plan/sessionState'
import { carriedToToday, isOpenTask, isTrainingTask } from '../todo/taskRules'
import type { Task } from '../todo/types'
import { spanDay, spanLaterDays, spanLastDay } from '../items/itemRules'
import { MONTH_KINDS, type MonthKind } from './monthKinds'
import { repeatState } from './dayItems'
import { DATE_EMOJI, dateLine, type YearlyDate } from '../dates/dateRules'

export { MONTH_KINDS, hiddenOf, toggleHidden, type MonthKind } from './monthKinds'

/** The checkbox's word, its tooltip, its emoji (the key to the emoji in the days — owner, 11.12.2026: "small emojis
 *  please") and the category tint of its box (THEME §2.5 — an identity, never a status). Plans is the slate (6): the
 *  plum (3) beside Training's violet (2) read as one purple. */
export const MONTH_KIND: Record<MonthKind, { label: string; tip: string; emoji: string; tint: 1 | 2 | 3 | 4 | 5 | 6 }> = {
  dates:    { label: 'Dates',    emoji: '🎂', tip: 'Dates — birthdays, anniversaries and your other important dates', tint: 3 },
  tasks:    { label: 'Tasks',    emoji: '📋', tip: 'Tasks — the ones with a time: open, done, missed, skipped and cancelled on each day', tint: 1 },
  training: { label: 'Training', emoji: '🏋️', tip: 'Training — workouts done, and sessions planned, still open, missed or skipped', tint: 2 },
  plans:    { label: 'Plans',    emoji: '🗓️', tip: 'Plans — the day\'s slots', tint: 6 },
  media:    { label: 'Media',    emoji: '🎬📺', tip: 'Media — films (🎬) and episodes (📺) watched', tint: 4 },
  money:    { label: 'Money',    emoji: '💸', tip: 'Money — spent in Shop (purchases and costs, less refunds)', tint: 5 },
}

/** A film's and an episode's emoji on the Media line (the line's emoji is its first thing's). */
export const FILM_EMOJI = '🎬'
export const EPISODE_EMOJI = '📺'
/** A training thing's mark in a list (review, 14.12.2026: one rule on the Month and the Diary): 🏃 for cardio — a
 *  Strava activity, a Watch walk or ride — and 🏋️ (the Training kind's) for strength — a Hevy workout. */
export const CARDIO_EMOJI = '🏃'

/** One day's line for one kind: its emoji, its name and the part after the name (`tail`: the state word, ✓, S2E11,
 *  "+N" — never cut: a missed task must never read as open), the whole text, and every name in words (the day's
 *  button reads it aloud and shows it on hover — no emoji there). `wraps`: the Tasks counts, which wrap once rather
 *  than lose a count (owner-critic, 25.11.2026: "1 done · 2 missed · 1 cancelled" at 1469). `counts`: the Tasks
 *  line's counts form, for a day too narrow to name its one task with its word ("1 missed"). */
export interface MonthLine { emoji: string; name: string; tail: string; text: string; said: string; wraps?: boolean; counts?: string }

/** A line from its name and what follows it (its state, S2E11, "+N"). */
const line = (emoji: string, name: string, tail: string, said: string, extra: Pick<MonthLine, 'wraps' | 'counts'> = {}): MonthLine =>
  ({ emoji, name, tail, text: tail ? `${name} ${tail}` : name, said, ...extra })

/** A title with one leading emoji taken off (an episode plan starts "📺 ", planThis.ts): the line has its own. */
export function stripLeadEmoji(title: string): string {
  return title.replace(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*\s*/u, '').trim() || title.trim()
}

/** "First +2": the first thing's text and how many more. */
const plus = (total: number) => (total > 1 ? `+${total - 1}` : '')
const joined = (...parts: string[]) => parts.filter(Boolean).join(' ')


/** The Dates line (254): the day's first important date by name with its own emoji, "+N" for the rest; the button reads each
 *  with its years ("Ola Nordmann turns 40"). */
export function datesLine(dates: readonly YearlyDate[], day: string): MonthLine | null {
  if (!dates.length) return null
  return line(DATE_EMOJI[dates[0].kind], dates[0].name, plus(dates.length), dates.map(d => dateLine(d, day)).join(', '))
}

/** "3 open · 2 done · 1 missed · 1 skipped · 1 cancelled" — each part only when there is one; nothing on a day with
 *  none. A missed day (a repeat day that passed unticked, 156), a skipped one (Skip this day, On leave — dayItems'
 *  repeatState) and a cancelled task are part of the day's record. */
export function tasksText(open: number, done: number, missed = 0, cancelled = 0, skipped = 0): string | null {
  const parts = [open > 0 && `${open} open`, done > 0 && `${done} done`, missed > 0 && `${missed} missed`, skipped > 0 && `${skipped} skipped`, cancelled > 0 && `${cancelled} cancelled`]
    .filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** A task's state on its calendar day — open, done, missed, skipped (a repeat's day, never "Cancelled") or cancelled —
 *  as calendarTaskCounts counts it. */
export type TaskDayState = 'open' | 'done' | 'missed' | 'skipped' | 'cancelled'
export interface TaskOnDay { title: string; state: TaskDayState }

/** The word after a task's name on the line — its state's own word, capitalised ("Job Power · Missed"); none while
 *  open. (A training session's words are Training's, SESSION_LABEL.) */
const taskWord = (state: TaskDayState) => (state === 'open' ? '' : `${state[0].toUpperCase()}${state.slice(1)}`)
const taskTail = (t: TaskOnDay) => (taskWord(t.state) ? `· ${taskWord(t.state)}` : '')
const taskSaid = (t: TaskOnDay) => joined(stripLeadEmoji(t.title), taskTail(t))

/** The Tasks line: one task by name ("Job Power · Missed"), several by their counts ("2 open · 1 done · 1 missed"). */
export function tasksLine(c: { open: number; done: number; missed?: number; cancelled?: number; skipped?: number }, names: readonly TaskOnDay[] = []): MonthLine | null {
  const text = tasksText(c.open, c.done, c.missed, c.cancelled, c.skipped)
  if (!text) return null
  const total = c.open + c.done + (c.missed ?? 0) + (c.cancelled ?? 0) + (c.skipped ?? 0)
  const emoji = MONTH_KIND.tasks.emoji
  if (total === 1 && names.length === 1) return line(emoji, stripLeadEmoji(names[0].title), taskTail(names[0]), taskSaid(names[0]), { counts: text })
  return line(emoji, text, '', names.length === total ? names.map(taskSaid).join(', ') : text, { wraps: true })
}

/** One training session on a day, as Training's calendar has it (dayDataFor): a workout done that day; a plan no
 *  workout that day covered, with THE status (sessionState) and, when a workout on another day closed it, that day
 *  and the shift; or a Strava activity (one a plan names as done by it is that plan's). */
export type TrainingThing =
  | { kind: 'workout'; title: string }
  | { kind: 'plan'; title: string; state: SessionState; elsewhere?: { date: string; shift: number } | null }
  | { kind: 'activity'; title: string }

/** Which leads a day's line: what was done first, then what is still to come or open, in Training's day-mark order
 *  (monthGridModel.dayMarkOf: done, today, pending, missed, upcoming, elsewhere, skipped). */
function trainingRank(t: TrainingThing): number {
  if (t.kind === 'workout') return 0
  if (t.kind === 'activity') return 2
  if (t.elsewhere) return 7
  return { done: 1, now: 3, today: 3, pending: 4, missed: 5, upcoming: 6, skipped: 8 }[t.state]
}

/** "Lower A ✓", "Morning Run ✓" (a Strava activity is done), "Lower A", "Lower A · Still open", "Lower A · Missed", "Lower A · Skipped", "Lower A ✓ +2d" — the
 *  state words are Training's own (SESSION_LABEL, shiftShort); missed is never a warning (training rule). */
function trainingTail(t: TrainingThing): string {
  if (t.kind !== 'plan') return '✓'
  if (t.elsewhere) return joined('✓', shiftShort(t.elsewhere.shift))
  if (t.state === 'done') return '✓'
  if (t.state === 'pending' || t.state === 'missed' || t.state === 'skipped') return `· ${SESSION_LABEL[t.state]}`
  return ''
}

/** In words for the day's button: "Lower A · Done", "Lower A · Done 26.11.2026 · 2 days late" (sessionRef's
 *  planStateWord), "Lower A · Upcoming", "Run · Strava". */
function trainingSaid(t: TrainingThing): string {
  const title = stripLeadEmoji(t.title)
  if (t.kind === 'workout') return `${title} · ${SESSION_LABEL.done}`
  if (t.kind === 'activity') return `${title} · Strava`
  return `${title} · ${t.elsewhere ? doneWord(t.elsewhere.shift, t.elsewhere.date) : SESSION_LABEL[t.state]}`
}

/** The Training line: the day's first session by name with its state, "+N" for the rest (two workouts: "+1"). */
export function trainingLine(things: readonly TrainingThing[]): MonthLine | null {
  if (!things.length) return null
  const sorted = [...things].map((t, i) => ({ t, i })).sort((a, b) => trainingRank(a.t) - trainingRank(b.t) || a.i - b.i).map(x => x.t)
  return line(MONTH_KIND.training.emoji, stripLeadEmoji(sorted[0].title), joined(trainingTail(sorted[0]), plus(sorted.length)), sorted.map(trainingSaid).join(', '))
}

/** The Plans line: the day's first slot by its title, "+N" for the rest (`titles` in the day's order). */
export function plansLine(titles: readonly string[]): MonthLine | null {
  if (!titles.length) return null
  const names = titles.map(stripLeadEmoji)
  return line(MONTH_KIND.plans.emoji, names[0], plus(names.length), names.join(', '))
}

/** One dated watch with what it was: a film, or an episode of a show with its season and number. */
export interface MonthWatch {
  kind: 'movie' | 'episode'
  /** The film's or the show's title (null: not known). */
  title: string | null
  season?: number | null
  episode?: number | null
  /** TMDB's id of the film or the show — what the media popup opens. */
  tmdbId?: number | null
  /** The watch's own moment (ISO). */
  at: string
}

/** "S2E11" — the owner's way, no leading zeros (owner, 11.12.2026). */
export function episodeCode(season: number | null | undefined, episode: number | null | undefined): string | null {
  return season != null && episode != null ? `S${season}E${episode}` : null
}

/** The film's or the show's title ("A film" / "A show" when it is not known). */
const watchTitle = (w: MonthWatch) => (w.title ? stripLeadEmoji(w.title) : w.kind === 'movie' ? 'A film' : 'A show')

/** "Dune" or "Severance S2E11" — a watch by name. */
export function watchName(w: MonthWatch): string {
  return joined(watchTitle(w), w.kind === 'episode' ? episodeCode(w.season, w.episode) ?? '' : '')
}

/** The day's watches in the line's order: films first (each in watch order), then the episodes. */
export function watchOrder(watches: readonly MonthWatch[]): MonthWatch[] {
  const byTime = (a: MonthWatch, b: MonthWatch) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
  return [...watches.filter(w => w.kind === 'movie').sort(byTime), ...watches.filter(w => w.kind === 'episode').sort(byTime)]
}

/** The Media line: "🎬 Dune", "📺 Severance S2E11 +2" — a film leads, else the latest episode; "+N" for the rest. */
export function mediaLine(watches: readonly MonthWatch[]): MonthLine | null {
  if (!watches.length) return null
  const ordered = watchOrder(watches)
  const films = ordered.filter(w => w.kind === 'movie')
  const lead = films.length ? films[0] : ordered[ordered.length - 1]
  const code = lead.kind === 'episode' ? episodeCode(lead.season, lead.episode) : null
  return line(lead.kind === 'movie' ? FILM_EMOJI : EPISODE_EMOJI, watchTitle(lead), joined(code ?? '', plus(ordered.length)), ordered.map(watchName).join(', '))
}

/** Shop's own wording of a sum ("3 290 NOK", "−1 490 NOK", "… + 40 USD pending"); a price missing is "Amount unknown". */
export function moneyText(spent: Amount | null | undefined): string | null {
  if (!spent) return null
  return amountWords(spent) ?? 'Amount unknown'
}

/** The Money line: what the day spent ("💸 3 290 NOK"); the day's button names what it was spent on. */
export function moneyLine(spent: Amount | null | undefined, names: readonly string[] = []): MonthLine | null {
  const text = moneyText(spent)
  if (!text) return null
  return line(MONTH_KIND.money.emoji, text, '', names.length ? `${text} — ${names.join(', ')}` : text)
}

/** Whether a task counts on the Tasks line: a training session is the Training line's while that kind is shown,
 *  and counts under Tasks again when it is hidden — each thing counts once (owner-critic, 25.11.2026). */
export function onTasksLine(task: Pick<Task, 'source_type' | 'hevy_routine_id'>, trainingShown: boolean): boolean {
  return !trainingShown || !isTrainingTask(task)
}

// ── Tasks on a calendar day: only the ones with a time ──────────────────────
// Owner, 07.12.2026, on anytime tasks: "tasks like those which are marked as anytime shows on the calendar. These
// are just tasks. They should not be shown on calendar but still shown here" (the Day plan's ANYTIME list) — and
// which ones: "Every task without a time". The month's days and the week strip count a task only where the day plan
// gives it a time: its slot on that day (one with a start), its due time on its due day, or its repeat's time on the
// repeat's day. A dated task with no time, an undated one and an overdue one (today's ANYTIME row) count on no day.
// A display rule over rows already read: the task reads stay as they are (NEVER_HIDES).

export type CalendarTask = Pick<Task, 'id' | 'status' | 'due_date' | 'due_time' | 'completed_at'>
  & Partial<Pick<Task, 'closed_reason' | 'source_type' | 'hevy_routine_id' | 'schedule_block_id' | 'occurrence_date'>>

/** A slot as the calendar reads it: its day, its start (null: no time) and its task (fetchTimeBlocksRange). */
export interface CalendarSlot<T extends CalendarTask = CalendarTask> {
  date:       string
  start_time: string | null
  task?:      T | null
  /** 220 (D9): an iPhone event over several days — its length and last day (fetchTimeBlocksRange). */
  duration_minutes?: number
  end_date?:  string | null
}

/** A task with a time on a day, and that time (HH:MM:SS) — what Personal → Month's Upcoming list shows beside it. */
export interface TimedEntry<T extends CalendarTask = CalendarTask> {
  task: T
  time: string
  /** A later day of an iPhone event over several days (220, D9): which day it is ("Day 2 of 3") — it runs from 00:00. */
  span?: { n: number; of: number }
}

/**
 * The tasks with a time on each day, each once a day: a slot with a start on that day (the slot's task), a due
 * time on the due day, a repeat's day (156's task) on its own day when the repeat has a time (`timedPlans`: the
 * repeats with a start, id → start). A task with a slot on one day and a due time on another is on both, as the day
 * plan draws it; on one day by two of them, its time is the earliest. A slot's task is the range's own row when the
 * range read has it (a tick patches that row, so the day's count follows at once); the slot's embedded copy only for
 * a task the range read doesn't hold. The one rule for the month's days, the week strip and the month's Upcoming list.
 */
export function timedEntriesByDay<T extends CalendarTask>(tasks: readonly T[], slots: readonly CalendarSlot<T>[], timedPlans: ReadonlyMap<string, string>): Map<string, TimedEntry<T>[]> {
  const out = new Map<string, TimedEntry<T>[]>()
  const add = (day: string, task: T, time: string, span?: { n: number; of: number }) => {
    const list = out.get(day) ?? []
    const i = list.findIndex(x => x.task.id === task.id)
    if (i < 0) out.set(day, [...list, span ? { task, time, span } : { task, time }])
    else if (time < list[i].time) out.set(day, list.map((x, j) => (j === i ? { task: x.task, time } : x)))
  }
  const byId = new Map(tasks.map(t => [t.id, t]))
  for (const s of slots) {
    if (!s.start_time || !s.task) continue
    const task = byId.get(s.task.id) ?? s.task
    add(s.date, task, s.start_time)
    // A timed iPhone event over several days (D9) counts on each day it covers (an all-day one has no time: none).
    if (s.end_date && s.duration_minutes) {
      const row = { date: s.date, start_time: s.start_time, duration_minutes: s.duration_minutes, end_date: s.end_date }
      for (const d of spanLaterDays(row, '9999-12-31')) add(d, task, '00:00:00', spanDay(row, d) ?? undefined)
    }
  }
  for (const t of tasks) {
    if (!t.due_date) continue
    const planStart = t.schedule_block_id && t.occurrence_date === t.due_date ? timedPlans.get(t.schedule_block_id) : undefined
    if (t.due_time) add(t.due_date, t, t.due_time)
    else if (planStart) add(t.due_date, t, planStart)
  }
  return out
}

/** The open tasks with a time from `today` on, by day and then time — Personal → Month's Upcoming list (owner,
 *  07.12.2026, asked whether it drops the anytime tasks too: "Yes, drop them there too"). Days in date order. */
export function upcomingTimed<T extends CalendarTask>(byDay: ReadonlyMap<string, readonly TimedEntry<T>[]>, today: string): [string, TimedEntry<T>[]][] {
  return [...byDay]
    .filter(([day]) => day >= today)
    .map(([day, list]): [string, TimedEntry<T>[]] => [day, list.filter(e => isOpenTask(e.task)).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))])
    .filter(([, list]) => list.length > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * How a day's timed tasks count, as the day plan's timed rows show them: open (a past day's open task that today's
 * list carries counts nowhere — its live row is today's, and there it has no time; a repeat's day left open is
 * missed), done, missed (156) and cancelled. A closed task counts on its timed day whatever day it was closed on —
 * the calendar shows the plan's day (owner-critic, 07.12.2026: one rule for done, missed and cancelled).
 */
export function calendarTaskCounts(
  list: readonly CalendarTask[], day: string, today: string, lastDayOf?: (taskId: string) => string | null,
): { open: number; done: number; missed: number; cancelled: number; skipped: number } {
  const c = { open: 0, done: 0, missed: 0, cancelled: 0, skipped: 0 }
  for (const t of list) {
    // A repeat's day closed: its own words (dayItems.repeatState) — a skip (Skip this day, On leave) is Skipped, never
    // Cancelled.
    if (!isOpenTask(t) && t.schedule_block_id && t.occurrence_date) {
      const state = repeatState(t, day, today)
      if (state === 'done') c.done++
      else if (state === 'skipped') c.skipped++
      else c.missed++
      continue
    }
    if (isOpenTask(t)) {
      if (t.schedule_block_id && t.occurrence_date) { if (day < today) c.missed++; else c.open++ }
      // A span still on (D9) is open on each day it covers, never carried to today.
      else if (!carriedToToday(t, day, today, lastDayOf?.(t.id))) c.open++
    } else if (t.status === 'done') c.done++
    else if (t.closed_reason === 'missed') c.missed++
    else c.cancelled++
  }
  return c
}

/** Each of a day's timed tasks by name with its state, by the one rule calendarTaskCounts counts them with (a past
 *  day's open task that today's list carries has none: it is counted nowhere, so it is named nowhere). */
export function taskStatesOn<T extends CalendarTask & { title: string }>(list: readonly T[], day: string, today: string, lastDayOf?: (taskId: string) => string | null): TaskOnDay[] {
  const out: TaskOnDay[] = []
  for (const t of list) {
    const c = calendarTaskCounts([t], day, today, lastDayOf)
    const state = (['open', 'done', 'missed', 'skipped', 'cancelled'] as const).find(k => c[k] > 0)
    if (state) out.push({ title: t.title, state })
  }
  return out
}

/** The app's own slots per day with no task of their own, by title in the day's order (by start, an all-day one
 *  first): a timed task is the Tasks line's, a training slot the training line's — each thing counts once. */
export function plansByDay(slots: readonly { date: string; category: string; task_id?: string | null; title?: string | null; start_time?: string | null }[]): Map<string, { titles: string[] }> {
  const out = new Map<string, { titles: string[]; at: string[] }>()
  for (const s of slots) {
    if (s.category === 'training' || s.task_id) continue
    const d = out.get(s.date) ?? { titles: [], at: [] }
    d.titles.push(s.title?.trim() || 'Plan')
    d.at.push(s.start_time ?? '')
    out.set(s.date, d)
  }
  return new Map([...out].map(([day, d]) => {
    const order = d.titles.map((_, i) => i).sort((a, b) => (d.at[a] < d.at[b] ? -1 : d.at[a] > d.at[b] ? 1 : 0) || a - b)
    return [day, { titles: order.map(i => d.titles[i]) }]
  }))
}

/** The watches per day (each watch on its own day, as the year review reads them). */
export function mediaByDay<W extends { day: string }>(watches: readonly W[]): Map<string, W[]> {
  const out = new Map<string, W[]>()
  for (const w of watches) out.set(w.day, [...(out.get(w.day) ?? []), w])
  return out
}

/** Money spent per day, as Shop's Stats counts a month's spent: purchases and extra costs, less refunds; a sale is money in, not spent. */
export function moneyByDay(events: readonly { day: string; kind: 'bought' | 'cost' | 'sold' | 'refund'; amount: Amount }[]): Map<string, Amount> {
  const out = new Map<string, Amount>()
  for (const e of events) {
    if (e.kind === 'sold') continue
    const before = out.get(e.day) ?? ZERO
    out.set(e.day, e.kind === 'refund' ? minus(before, e.amount) : add(before, e.amount))
  }
  return out
}

/** One day's facts per kind; a kind that is not read (or has nothing) is left out. */
export interface MonthDayFacts {
  /** The important dates that fall on the day (dateRules.datesOn), and that day. */
  dates?:    { on: readonly YearlyDate[]; day: string }
  tasks?:    { open: number; done: number; missed?: number; cancelled?: number; skipped?: number; names?: readonly TaskOnDay[] }
  training?: readonly TrainingThing[]
  plans?:    { titles: readonly string[] }
  media?:    readonly MonthWatch[]
  money?:    Amount
  /** What the day's money was spent on, by name (monthHappened.moneyName). */
  moneyNames?: readonly string[]
}

/** Every kind's line for one day (null: nothing that day). */
export function dayLines(f: MonthDayFacts): Record<MonthKind, MonthLine | null> {
  return {
    dates:    f.dates ? datesLine(f.dates.on, f.dates.day) : null,
    tasks:    f.tasks ? tasksLine(f.tasks, f.tasks.names) : null,
    training: f.training ? trainingLine(f.training) : null,
    plans:    f.plans ? plansLine(f.plans.titles) : null,
    media:    f.media ? mediaLine(f.media) : null,
    money:    moneyLine(f.money, f.moneyNames),
  }
}

export interface MonthSlotLine { kind: MonthKind; line: MonthLine | null }

/**
 * The day's lines in fixed slots: one per shown kind, always in MONTH_KINDS'
 * order, an empty slot kept (null line) — so a kind stands in the same place in
 * every day. A hidden kind has no slot.
 */
export function shownSlots(lines: Record<MonthKind, MonthLine | null>, hidden: readonly MonthKind[]): MonthSlotLine[] {
  return MONTH_KINDS.filter(k => !hidden.includes(k)).map(kind => ({ kind, line: lines[kind] }))
}

/** The phone's marks (owner, 11.12.2026, asked what a phone's day shows: "Emoji marks" — "For example 🏋️ 📺 💸 in each
 *  day, without names. The names are in the What happened list when you tap the day."): one emoji per kind with
 *  something, in the kinds' order — the line's own (a day with only an episode shows 📺). */
export function dayMarks(slots: readonly MonthSlotLine[]): { kind: MonthKind; emoji: string }[] {
  return slots.flatMap(s => (s.line ? [{ kind: s.kind, emoji: s.line.emoji }] : []))
}

/** The fewest characters of a name worth showing beside its tail on one line ("Stret…" + "· Missed"). */
export const MIN_NAME_CHARS = 6

const chars = (s: string) => [...s].length

/**
 * How a line sits in a day `charsPerLine` characters wide — its tail (state word, ✓, S2E11, "+N") is never cut:
 * - `line`: the name and its tail on one row, the name cut where it must (at least MIN_NAME_CHARS of it left, and the
 *   ellipsis);
 * - `counts`: the Tasks counts — the counts line itself, or the counts form of one task too long to name with its
 *   word ("1 missed") — on one row, or two when longer (wrapping once rather than losing a count);
 * - `wrap`: any other line with too little room: two rows — the name runs on (cut to fit, `wrapName`) and its tail
 *   stays whole at the end of the last row.
 */
export function lineFit(l: Pick<MonthLine, 'text' | 'tail' | 'wraps' | 'counts'>, charsPerLine: number): { form: 'line' | 'counts' | 'wrap'; text: string; rows: 1 | 2 } {
  const rowsOf = (text: string): 1 | 2 => (chars(text) > charsPerLine ? 2 : 1)
  if (l.wraps) return { form: 'counts', text: l.text, rows: rowsOf(l.text) }
  // A cut name shows its ellipsis too: room for MIN_NAME_CHARS letters and "…" beside the tail and its gap.
  if (!l.tail || chars(l.text) <= charsPerLine || charsPerLine - chars(l.tail) - 2 >= MIN_NAME_CHARS) return { form: 'line', text: l.text, rows: 1 }
  if (l.counts) return { form: 'counts', text: l.counts, rows: rowsOf(l.counts) }
  return { form: 'wrap', text: l.text, rows: 2 }
}

/** A wrapped line's name, cut to what two rows hold beside its whole ending ("The Lighthouse Keepe… S1E2 +1"). */
export function wrapName(name: string, tail: string, charsPerLine: number): string {
  const room = 2 * charsPerLine - chars(tail) - 2
  const n = [...name]
  return n.length <= room ? name : `${n.slice(0, Math.max(MIN_NAME_CHARS, room - 1)).join('').trimEnd()}…`
}

/** How many rows a line takes in a day `charsPerLine` characters wide (lineFit). */
export function lineRows(l: Pick<MonthLine, 'text' | 'tail' | 'wraps' | 'counts'>, charsPerLine: number): 1 | 2 {
  return lineFit(l, charsPerLine).rows
}

/** The rows a day's room keeps: the most any day of the month has once every shown kind answered — so the month fits
 *  one screen (owner-critic, 25.11.2026). While reads are still coming it keeps `before` (the room the month took
 *  last time on this device, else 3), or more once the lines already shown need it, so nothing moves when one lands. */
export function monthLineRoom(perDay: readonly (readonly MonthSlotLine[])[], ready: boolean, charsPerLine = Infinity, before = 3): number {
  const most = Math.max(0, ...perDay.map(slots => slots.reduce((n, s) => n + (s.line ? lineRows(s.line, charsPerLine) : 0), 0)))
  return ready ? most : Math.max(before, most)
}

/**
 * The kinds whose lines show now: each as soon as its own reads and those of every shown kind above it have
 * answered (or failed). A day's lines are one order (THEME §5), so a line only ever lands under the ones shown —
 * never above them, pushing them down — while a quick kind still shows before a slower one below it.
 */
export function landedKinds(answered: Readonly<Record<MonthKind, boolean>>, hidden: readonly MonthKind[]): MonthKind[] {
  const out: MonthKind[] = []
  for (const k of MONTH_KINDS) {
    if (hidden.includes(k)) continue
    if (!answered[k]) break
    out.push(k)
  }
  return out
}

/** What a day's button reads aloud and shows on hover: the date, then each shown kind with every name, no emoji
 *  ("Wed 25.11.2026 — Tasks: Job Power · Missed; Media: Dune, Severance S2E11"). */
export function dayAccessibleName(dateLabel: string, slots: readonly MonthSlotLine[]): string {
  const said = slots.filter(s => s.line).map(s => `${MONTH_KIND[s.kind].label}: ${s.line!.said}`)
  return said.length ? `${dateLabel} — ${said.join('; ')}` : dateLabel
}

/** Each span's last day by its task, from the range's slots (220, D9) — calendarTaskCounts' `lastDayOf`. */
export function spanLastDays(slots: readonly CalendarSlot[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of slots) {
    if (s.end_date && s.task) out.set(s.task.id, spanLastDay({ date: s.date, start_time: s.start_time, duration_minutes: s.duration_minutes ?? 0, end_date: s.end_date }))
  }
  return out
}
