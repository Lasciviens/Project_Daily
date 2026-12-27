// Important dates (254, docs/features/dates.md): a birthday, an anniversary or another day that comes back every year. A row
// holds the day and the month, and the year only when known; the next one, the days left and the age are worked out here.
// Days are calendar days (yyyy-mm-dd): no clock or zone takes part. Pure and import-free: scripts/sync-dates-shared.mjs
// copies it into the phone gateway, and important_date_on / important_date_next are the database's own copies of the two
// day rules (scripts/verify-db-dates-deadlines.mjs compares them; scripts/verify-dates.cjs runs this file).

export type DateKind = 'birthday' | 'anniversary' | 'other'

/** What the rules read of a row. */
export interface YearlyDate { name: string; kind: DateKind; month: number; day: number; year: number | null }

/** Its emoji on a day (content, as the month's other lines have theirs). */
export const DATE_EMOJI: Readonly<Record<DateKind, string>> = { birthday: '🎂', anniversary: '💍', other: '⭐' }

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** Whether a day, a month and (when given) a year make a real day; 29.02 is one without a year, or with a leap year. */
export function isRealDay(day: number, month: number, year: number | null): boolean {
  if (!Number.isInteger(day) || !Number.isInteger(month) || month < 1 || month > 12 || day < 1 || day > DAYS_IN[month - 1]) return false
  return year === null || (Number.isInteger(year) && (month !== 2 || day !== 29 || leap(year)))
}

/** The day it falls on in a year: itself, and a 29.02 on 28.02 in a year without one. */
export function dayInYear(year: number, d: Pick<YearlyDate, 'month' | 'day'>): string {
  const day = d.month === 2 && d.day === 29 && !leap(year) ? 28 : d.day
  return `${pad(year, 4)}-${pad(d.month)}-${pad(day)}`
}

/** Its next one, on or after `from`. */
export function nextDay(d: Pick<YearlyDate, 'month' | 'day'>, from: string): string {
  const year = Number(from.slice(0, 4))
  const here = dayInYear(year, d)
  return here >= from ? here : dayInYear(year + 1, d)
}

/** Whole days from one day to another. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

/** How many years it is on that day; null without a year, and for the first time itself. */
export function yearsOn(d: Pick<YearlyDate, 'year'>, day: string): number | null {
  const years = d.year === null ? 0 : Number(day.slice(0, 4)) - d.year
  return years > 0 ? years : null
}

/** "Turns 40", "12 years" (one: "1 year"); null without a year. */
export function yearsWords(d: Pick<YearlyDate, 'kind' | 'year'>, day: string): string | null {
  const years = yearsOn(d, day)
  if (years === null) return null
  return d.kind === 'birthday' ? `Turns ${years}` : `${years} year${years === 1 ? '' : 's'}`
}

/** A birthday by name: "Ola Nordmann’s birthday"; a name that says it already stays as typed. */
export const birthdayName = (name: string): string => (/birthday/i.test(name) ? name : `${name}’s birthday`)

/** What the day is, in one line: "Ola Nordmann turns 40", "Ola Nordmann’s birthday", "Our wedding · 12 years". */
export function dateLine(d: YearlyDate, day: string): string {
  const name = d.name.trim()
  const years = yearsOn(d, day)
  if (d.kind === 'birthday') return years !== null && !/birthday/i.test(name) ? `${name} turns ${years}` : birthdayName(name)
  return years !== null ? `${name} · ${yearsWords(d, day)}` : name
}

/** The rows that fall on a day, in name order. */
export function datesOn<T extends YearlyDate>(rows: readonly T[], day: string): T[] {
  return rows.filter(d => dayInYear(Number(day.slice(0, 4)), d) === day).sort((a, b) => a.name.localeCompare(b.name))
}

/** Every row with its next day and the days left, the nearest first. */
export function comingUp<T extends YearlyDate>(rows: readonly T[], today: string): { row: T; day: string; left: number }[] {
  return rows
    .map(row => { const day = nextDay(row, today); return { row, day, left: daysBetween(today, day) } })
    .sort((a, b) => a.left - b.left || a.row.name.localeCompare(b.row.name))
}
