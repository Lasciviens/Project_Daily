// The shape of a day's "What happened" (Diary v2; owner, 14.12.2026: "What I was expecting from ai made Your day’s
// story was actually a improved way of What happened.." — "Grouped by part of day" — "Better visuality... A training
// in example took 52 minutes show it like 16:26 to 15:18 vertically blocked." — "Design should be clean ok?"). Pure:
// the part of the day a row is listed under and how tall a block is drawn — the one rule the Diary and the Month's
// picked day share (HappenedList). Code only, no AI (AGENTS.md: "AI last"). scripts/verify-diary-timeline.cjs runs it.

/** Where a row is listed. `allday`: a thing of the whole day (health, doses, money, a trip over several days, a
 *  missed task with no time) — after every part with a clock time. */
export type DayPart = 'night' | 'morning' | 'day' | 'evening' | 'allday'

/** The parts in the order they are listed, with their small headings. */
export const DAY_PARTS: readonly DayPart[] = ['night', 'morning', 'day', 'evening', 'allday']
export const DAY_PART_LABEL: Record<DayPart, string> = {
  night: 'Night', morning: 'Morning', day: 'Day', evening: 'Evening', allday: 'All day',
}

/** Where each part starts, in minutes after midnight on the device's (Oslo) clock — the lead's decision, 14.12.2026:
 *  Night 00:00–04:59 (after midnight, before an early start), Morning 05:00–11:59, Day 12:00–16:59, Evening
 *  17:00–23:59. */
export const PART_START = { morning: 5 * 60, day: 12 * 60, evening: 17 * 60 } as const
/** Minutes in a day: a row sorted here or later is a thing of the whole day. */
export const DAY_MINUTES = 24 * 60

/** The part a row's sort minute falls in: a clock minute of the day, or `DAY_MINUTES` and up for the whole day. */
export function partOfMinute(minute: number): DayPart {
  if (!Number.isFinite(minute) || minute >= DAY_MINUTES || minute < 0) return 'allday'
  if (minute < PART_START.morning) return 'night'
  if (minute < PART_START.day) return 'morning'
  if (minute < PART_START.evening) return 'day'
  return 'evening'
}

/** A thing with a start and an end, drawn as a block: its clock times and how long it was (its own length — a
 *  workout's minutes, the night's hours asleep, a book's minutes read). */
export interface RowSpan {
  /** "HH:MM" */
  from:    string
  /** "HH:MM" */
  to:      string
  minutes: number
}

/** How tall a block is drawn, in rem (a minimum: its text may make it taller). The lead's scale, 14.12.2026: 4 rem an
 *  hour for the first hour (a 52-minute workout ≈ 3.5 rem), then 0.6 rem for each further hour, between 2.75 rem (a
 *  5-minute thing still holds its two lines) and 8.5 rem (an 8-hour work day ≈ 8.2 rem — about a third of a phone held
 *  sideways, never the whole screen). */
export const BLOCK_REM = { perFirstHour: 4, perLaterHour: 0.6, min: 2.75, max: 8.5 } as const

export function blockRem(minutes: number): number {
  const m = Math.max(0, Number.isFinite(minutes) ? minutes : 0)
  const h = m / 60
  const rem = h <= 1 ? h * BLOCK_REM.perFirstHour : BLOCK_REM.perFirstHour + (h - 1) * BLOCK_REM.perLaterHour
  return Math.round(Math.min(BLOCK_REM.max, Math.max(BLOCK_REM.min, rem)) * 100) / 100
}

/** "52 min" under an hour, else the app's own "7h 53m" (formatDurationMinutes; the sleep hours read the same). */
export function minutesText(minutes: number): string {
  const m = Math.round(minutes)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return r ? `${h}h ${r}m` : `${h}h`
}

/** A block's line: "15:26–16:18 · 52 min". */
export function spanLine(s: RowSpan): string {
  return `${s.from}–${s.to} · ${minutesText(s.minutes)}`
}

/** Rows cut into their parts of the day, in order; a part with no rows is left out. The rows arrive sorted, so a
 *  part's rows keep their order. */
export function groupByPart<R extends { part: DayPart }>(rows: readonly R[]): { part: DayPart; rows: R[] }[] {
  return DAY_PARTS.map(part => ({ part, rows: rows.filter(r => r.part === part) })).filter(g => g.rows.length > 0)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The device's clock time ("HH:MM") of an instant, or null. */
export function clockOf(ms: number): string | null {
  if (!Number.isFinite(ms)) return null
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A span from an instant and a length (or an end instant): null when it can't be one (no length, or under a minute). */
export function spanFrom(startIso: string | null | undefined, minutes: number | null | undefined, endIso?: string | null): RowSpan | null {
  if (!startIso) return null
  const start = Date.parse(startIso)
  if (!Number.isFinite(start)) return null
  const end = endIso ? Date.parse(endIso) : NaN
  const length = minutes != null && minutes > 0 ? minutes : Number.isFinite(end) && end > start ? Math.round((end - start) / 60_000) : null
  if (length == null || length < 1) return null
  const endMs = Number.isFinite(end) && end > start ? end : start + length * 60_000
  const from = clockOf(start), to = clockOf(endMs)
  return from && to ? { from, to, minutes: length } : null
}

/** A span of clock times on one day ("08:12" → "16:05"); null when the end isn't after the start. */
export function spanOfClock(from: string | null | undefined, to: string | null | undefined): RowSpan | null {
  const m = (t: string | null | undefined) => (t && /^\d{2}:\d{2}/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)
  const a = m(from), b = m(to)
  if (a == null || b == null || b <= a) return null
  return { from: from!.slice(0, 5), to: to!.slice(0, 5), minutes: b - a }
}
