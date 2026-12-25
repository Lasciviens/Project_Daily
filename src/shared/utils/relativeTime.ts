import { differenceInMonths, isToday, isYesterday } from 'date-fns'
import { formatDate, formatTime } from './dateFormat'

const DAY_MIN = 1440
const MONTH_MIN = 30 * DAY_MIN
const many = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** How far apart two moments are, in words ("less than a minute", "about 2 hours", "3 days"). */
function distance(from: Date, to: Date): string {
  // On the clock, not in elapsed time: over a clock change "1 day" stays one.
  const min = Math.round((to.getTime() - from.getTime()) / 60_000 - (to.getTimezoneOffset() - from.getTimezoneOffset()))
  if (min < 1) return 'less than a minute'
  if (min < 45) return many(min, 'minute')
  if (min < 90) return 'about 1 hour'
  if (min < DAY_MIN) return `about ${many(Math.round(min / 60), 'hour')}`
  if (min < 2520) return '1 day'
  if (min < MONTH_MIN) return many(Math.round(min / DAY_MIN), 'day')
  if (min < 2 * MONTH_MIN) return `about ${many(Math.round(min / MONTH_MIN), 'month')}`
  const months = differenceInMonths(to, from)
  if (months < 12) return many(Math.round(min / MONTH_MIN), 'month')
  const years = Math.trunc(months / 12), rest = months % 12
  return rest < 3 ? `about ${many(years, 'year')}` : rest < 9 ? `over ${many(years, 'year')}` : `almost ${many(years + 1, 'year')}`
}

/** "3 days ago", "in about 2 hours". The words date-fns' formatDistanceToNow says (verify-start-work compares them): its
 *  formatters and their language file were 5 kB of every page. */
export function timeAgo(d: Date, now: Date = new Date()): string {
  return d.getTime() > now.getTime() ? `in ${distance(now, d)}` : `${distance(d, now)} ago`
}

/**
 * #47 — human, native-feeling relative time. "just now" / "14:30" (today) /
 * "Yesterday 09:12" / "3 hours ago" (this week) / "12.07.2026" (older). Safe on bad input (returns '').
 */
export function relativeTime(input: string | number | Date): string {
  const d = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(d.getTime())) return ''
  const diffMs = Date.now() - d.getTime()
  if (Math.abs(diffMs) < 60_000) return 'just now'
  if (isToday(d)) return formatTime(d)
  if (isYesterday(d)) return `Yesterday ${formatTime(d)}`
  if (Math.abs(diffMs) < 7 * 24 * 60 * 60 * 1000) return timeAgo(d)
  return formatDate(d)
}
