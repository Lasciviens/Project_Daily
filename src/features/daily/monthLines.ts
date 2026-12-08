// Personal → Month: one short line per kind under each date (owner, 25.11.2026:
// "Bigger calendar. Text under dates about the insight. I want to see overview
// on my month."; "Also some checkbox to hide or show categories."). Pure: each
// line is worked out from its feature's own reads and rules — the task counts
// from taskRules, the training mark from Training's calendar, the watches from
// the year review, the money from Shop's Stats — and nothing is stored.
// scripts/verify-month-lines.cjs runs it.

import { add, minus, ZERO, type Amount } from '../shop/ownModel'
import { amountWords } from '../shop/components/shopFormat'
import { DAY_MARK_LABEL, type DayMark } from '../training/components/calendar/monthGridModel'
import { carriedToToday, isOpenTask, isTrainingTask } from '../todo/taskRules'
import type { Task } from '../todo/types'
import { spanDay, spanLaterDays, spanLastDay } from '../items/itemRules'

/** The kinds, in the order their lines stand in every day. */
export const MONTH_KINDS = ['tasks', 'training', 'plans', 'media', 'money'] as const
export type MonthKind = typeof MONTH_KINDS[number]

/** The checkbox's word, its tooltip, and the category tint of its dot (THEME §2.5 — an identity, never a status).
 *  Plans is the slate (6): the plum (3) beside Training's violet (2) read as one purple at a dot's size. */
export const MONTH_KIND: Record<MonthKind, { label: string; tip: string; tint: 1 | 2 | 3 | 4 | 5 | 6 }> = {
  tasks:    { label: 'Tasks',    tip: 'Tasks — the ones with a time: open, done, missed and cancelled on each day', tint: 1 },
  training: { label: 'Training', tip: 'Training — trained, planned or missed', tint: 2 },
  plans:    { label: 'Plans',    tip: 'Plans — the day\'s slots', tint: 6 },
  media:    { label: 'Media',    tip: 'Media — films and episodes watched', tint: 4 },
  money:    { label: 'Money',    tip: 'Money — spent in Shop (purchases and costs, less refunds)', tint: 5 },
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "3 open · 2 done · 1 missed · 1 cancelled" — each part only when there is one; nothing on a day with none. A
 *  missed day (a repeat day that passed unticked, 156) and a cancelled task are part of the day's record. */
export function tasksText(open: number, done: number, missed = 0, cancelled = 0): string | null {
  const parts = [open > 0 && `${open} open`, done > 0 && `${done} done`, missed > 0 && `${missed} missed`, cancelled > 0 && `${cancelled} cancelled`]
    .filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** "Trained" (×N for more than one workout), else the day's plan mark in Training's own words ("Planned", "Missed plan"). */
export function trainingText(sessions: number, mark: DayMark | null): string | null {
  if (sessions > 0) return sessions === 1 ? DAY_MARK_LABEL.done : `${DAY_MARK_LABEL.done} ×${sessions}`
  return mark ? DAY_MARK_LABEL[mark] : null
}

/** "2 plans" — the app's own slots (Google Calendar's events went with it, 25.11.2026). */
export function plansText(slots: number): string | null {
  return slots > 0 ? plural(slots, 'plan') : null
}

/** "1 film · 3 ep" — short, so it fits a day's line (the whole words are in the day's name: dayAccessibleName). */
export function mediaText(films: number, episodes: number): string | null {
  const parts = [films > 0 && plural(films, 'film'), episodes > 0 && `${episodes} ep`].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** Shop's own wording of a sum ("3 290 NOK", "−1 490 NOK", "… + 40 USD pending"); a price missing is "Amount unknown". */
export function moneyText(spent: Amount | null | undefined): string | null {
  if (!spent) return null
  return amountWords(spent) ?? 'Amount unknown'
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
): { open: number; done: number; missed: number; cancelled: number } {
  const c = { open: 0, done: 0, missed: 0, cancelled: 0 }
  for (const t of list) {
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

/** The app's own slots per day with no task of their own: a timed task is the Tasks line's, a training slot the
 *  training line's — each thing counts once. */
export function plansByDay(slots: readonly { date: string; category: string; task_id?: string | null }[]): Map<string, { slots: number }> {
  const out = new Map<string, { slots: number }>()
  for (const s of slots) if (s.category !== 'training' && !s.task_id) out.set(s.date, { slots: (out.get(s.date)?.slots ?? 0) + 1 })
  return out
}

/** Films and episodes watched per day (each watch on its own day, as the year review reads them). */
export function mediaByDay(watches: readonly { day: string; kind: 'movie' | 'episode' }[]): Map<string, { films: number; episodes: number }> {
  const out = new Map<string, { films: number; episodes: number }>()
  for (const w of watches) {
    const d = out.get(w.day) ?? { films: 0, episodes: 0 }
    if (w.kind === 'movie') d.films++
    else d.episodes++
    out.set(w.day, d)
  }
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

/** How many money events (purchases, extra costs, refunds) fall on each day — the phone's count for Money. */
export function moneyCountByDay(events: readonly { day: string; kind: 'bought' | 'cost' | 'sold' | 'refund' }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of events) if (e.kind !== 'sold') out.set(e.day, (out.get(e.day) ?? 0) + 1)
  return out
}

/** One day's facts per kind; a kind that is not read (or has nothing) is left out. */
export interface MonthDayFacts {
  tasks?:    { open: number; done: number; missed?: number; cancelled?: number }
  training?: { sessions: number; mark: DayMark | null }
  plans?:    { slots: number }
  media?:    { films: number; episodes: number }
  money?:    Amount
  /** Money events that day (moneyCountByDay). */
  moneyItems?: number
}

/** Every kind's line for one day (null: nothing that day). */
export function dayTexts(f: MonthDayFacts): Record<MonthKind, string | null> {
  return {
    tasks:    f.tasks ? tasksText(f.tasks.open, f.tasks.done, f.tasks.missed, f.tasks.cancelled) : null,
    training: f.training ? trainingText(f.training.sessions, f.training.mark) : null,
    plans:    f.plans ? plansText(f.plans.slots) : null,
    media:    f.media ? mediaText(f.media.films, f.media.episodes) : null,
    money:    moneyText(f.money),
  }
}

/** Every kind's count for one day — the phone's tiny numbers (owner, 25.11.2026: counts instead of dots): the day's
 *  task rows, its workouts (1 for a plan mark), its slots, its watches, its money events. 0: nothing that day. */
export function dayCounts(f: MonthDayFacts): Record<MonthKind, number> {
  const t = f.tasks
  return {
    tasks:    t ? t.open + t.done + (t.missed ?? 0) + (t.cancelled ?? 0) : 0,
    training: f.training ? (f.training.sessions || (f.training.mark ? 1 : 0)) : 0,
    plans:    f.plans?.slots ?? 0,
    media:    f.media ? f.media.films + f.media.episodes : 0,
    money:    f.moneyItems ?? (f.money ? 1 : 0),
  }
}

export interface MonthSlotLine { kind: MonthKind; text: string | null; count: number }

/**
 * The day's lines in fixed slots: one per shown kind, always in MONTH_KINDS'
 * order, an empty slot kept (null text, count 0) — so a kind stands in the same
 * place in every day. A hidden kind has no slot.
 */
export function shownSlots(texts: Record<MonthKind, string | null>, hidden: readonly MonthKind[], counts?: Record<MonthKind, number>): MonthSlotLine[] {
  return MONTH_KINDS.filter(k => !hidden.includes(k)).map(kind => ({ kind, text: texts[kind], count: texts[kind] ? (counts?.[kind] ?? 0) : 0 }))
}

/** How many rows a line takes in a day `charsPerLine` characters wide: one, or two when it is longer (a line wraps
 *  once rather than being cut — "1 done · 2 missed · 1 cancelled" at 1469; owner-critic, 25.11.2026). */
export function lineRows(text: string, charsPerLine: number): 1 | 2 {
  return text.length > charsPerLine ? 2 : 1
}

/** The rows a day's room keeps: the most any day of the month has once every shown kind answered — so the month fits
 *  one screen (owner-critic, 25.11.2026). While reads are still coming it keeps `before` (the room the month took
 *  last time on this device, else 3), or more once the lines already shown need it, so nothing moves when one lands. */
export function monthLineRoom(perDay: readonly (readonly MonthSlotLine[])[], ready: boolean, charsPerLine = Infinity, before = 3): number {
  const most = Math.max(0, ...perDay.map(slots => slots.reduce((n, s) => n + (s.text ? lineRows(s.text, charsPerLine) : 0), 0)))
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

/** What a day's button reads aloud and shows on hover: the date, then each shown line ("Wed 25.11.2026 — Tasks: 3 open; Training: Trained"). */
export function dayAccessibleName(dateLabel: string, slots: readonly MonthSlotLine[]): string {
  const said = slots.filter(s => s.text).map(s => `${MONTH_KIND[s.kind].label}: ${s.text}`)
  return said.length ? `${dateLabel} — ${said.join('; ')}` : dateLabel
}

// ── The device's choice of kinds ────────────────────────────────────────────
// Stored as the HIDDEN kinds, so a kind added later shows by default.

/** The stored text as hidden kinds; anything else (an old or hand-edited value) is none hidden. */
export function hiddenOf(raw: string | null): MonthKind[] {
  if (!raw) return []
  try {
    const v: unknown = JSON.parse(raw)
    if (!Array.isArray(v)) return []
    return MONTH_KINDS.filter(k => v.includes(k))
  } catch {
    return []
  }
}

/** Show or hide one kind; the list stays in MONTH_KINDS' order with no repeats. */
export function toggleHidden(hidden: readonly MonthKind[], kind: MonthKind): MonthKind[] {
  const next = hidden.includes(kind) ? hidden.filter(k => k !== kind) : [...hidden, kind]
  return MONTH_KINDS.filter(k => next.includes(k))
}

/** Each span's last day by its task, from the range's slots (220, D9) — calendarTaskCounts' `lastDayOf`. */
export function spanLastDays(slots: readonly CalendarSlot[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of slots) {
    if (s.end_date && s.task) out.set(s.task.id, spanLastDay({ date: s.date, start_time: s.start_time, duration_minutes: s.duration_minutes ?? 0, end_date: s.end_date }))
  }
  return out
}
