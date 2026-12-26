// Home's day card on a phone, folded to what matters now (owner, 26.12.2026: "B both" — picture B, "What matters now"):
// the overdue ones as one line with their number, then a few rows of the day, and "All · n" for the whole list in its
// place. It only decides which of the rows that are already there are drawn first — never a read, never a filter on one
// (NEVER_HIDES). Pure — scripts/verify-folded-day.cjs.
import type { DayRow, DayRows, RowTask } from './dayItems'

/** At least so many rows of the day under the overdue line, when the day has them. */
export const FOLDED_ROWS = 4
/** So long after it was added a task stays in sight (`isFresh`). */
export const FRESH_MS = 10 * 60_000
/** Fewer rows than this out of sight are not worth a fold: the list stays whole. */
const WORTH_FOLDING = 3

export interface FoldedDay<T extends RowTask> {
  /** Overdue and not on show below: the one line, and its rows once it is opened. */
  late:    DayRow<T>[]
  /** What has started or passed today and is still to do, and what is on now — every one of them, by time. */
  started: DayRow<T>[]
  /** What comes next, by time. */
  next:    DayRow<T>[]
  /** Today's without a time, in the list's own order. */
  anytime: DayRow<T>[]
  /** The rows of the whole list — what "All" shows. */
  total:   number
}

/**
 * Today's rows folded, or null when the whole list is the better answer (it would hide only a row or two). Everything
 * started and unticked stays in sight however many they are, and one row of what comes next with it; the rest fills up
 * to FOLDED_ROWS. `isHeld`: ticked a moment ago — it keeps its place while its tick is seen (useTickHold). `isFresh`: added a
 * moment ago — it is in sight wherever it stands, or an add would seem to have done nothing.
 */
export function foldDay<T extends RowTask>(rows: DayRows<T>, o: {
  nowHour: number
  isLate:  (row: DayRow<T>) => boolean
  isHeld?: (row: DayRow<T>) => boolean
  isFresh?: (row: DayRow<T>) => boolean
}): FoldedDay<T> | null {
  // Yesterday's tail and a slot with no task have nothing to tick: they are over when their time is.
  const nothingToTick = (r: DayRow<T>) => r.state === null || (r.spillover && !r.carriesTask)
  const over = (r: DayRow<T>) => (r.endHour ?? r.startHour ?? 0) <= o.nowHour
  const toDo = (r: DayRow<T>) => !!o.isHeld?.(r) || (nothingToTick(r) ? !over(r) : r.state === 'open')

  const timed = rows.timed.filter(toDo)
  const started = timed.filter(r => r.startHour! <= o.nowHour)
  const ahead = timed.filter(r => r.startHour! > o.nowHour)
  const firstOr = (list: DayRow<T>[], n: number) => list.filter((r, i) => i < n || !!o.isFresh?.(r))
  const next = firstOr(ahead, Math.max(1, FOLDED_ROWS - started.length))
  const anytime = firstOr(rows.anytime.filter(r => !o.isLate(r)), Math.max(0, FOLDED_ROWS - started.length - next.length))

  const shown = new Set([...started, ...next, ...anytime].map(r => r.key))
  const late = [...rows.anytime, ...rows.timed].filter(r => !shown.has(r.key) && o.isLate(r))
  const total = rows.timed.length + rows.anytime.length + rows.done.length + rows.cancelled.length
  return total - shown.size < WORTH_FOLDING ? null : { late, started, next, anytime, total }
}
