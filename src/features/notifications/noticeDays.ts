// The center's day groups (owner, 03.12.2026: "Make it look like a professional app notification center"): newest first,
// one heading per day — Today, Yesterday, else the date with its weekday, as every list of days (dayName). Pure.

/** A day's heading, from the day (YYYY-MM-DD) and the reader's today. */
import { dayName } from '../../shared/utils/dayWords'

export function noticeDayLabel(day: string, today: string): string {
  return dayName(day, today)
}

/** Rows (newest first) as day groups in the same order; `dayOf` gives a row's local day. */
export function groupNoticesByDay<T>(rows: readonly T[], dayOf: (row: T) => string, today: string): { day: string; label: string; rows: T[] }[] {
  const out: { day: string; label: string; rows: T[] }[] = []
  for (const r of rows) {
    const day = dayOf(r)
    const last = out[out.length - 1]
    if (last && last.day === day) last.rows.push(r)
    else out.push({ day, label: noticeDayLabel(day, today), rows: [r] })
  }
  return out
}
