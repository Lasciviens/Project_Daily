import { formatWeekdayDate } from './dateFormat'

// How many days, in the same words on every page (THEME §11). Whole days, counted by the calendar: what each caller hands in.
// A chip too small for a sentence says "2d overdue"; a moment within the day is relativeTime's.

/** "today", "yesterday", "5 days ago"; from two months on "3 months ago", from two years on "2 years ago". */
export function daysAgo(days: number): string {
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 60) return `${days} days ago`
  if (days < 730) return `${Math.floor(days / 30)} months ago`
  return `${Math.floor(days / 365)} years ago`
}

/** "today", "tomorrow", "in 5 days". */
export const inDays = (days: number): string => (days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`)

/** The same words at the start of a line or in a column of their own: "Tomorrow", "In 5 days". */
export const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

const utc = (day: string) => Date.parse(`${day}T00:00:00Z`)

/** A day's name (days as YYYY-MM-DD): "Today", "Yesterday", "Tomorrow", else "Wed 08.10.2026". */
export function dayName(day: string, today: string): string {
  const diff = Math.round((utc(day) - utc(today)) / 86_400_000)
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : formatWeekdayDate(day)
}
