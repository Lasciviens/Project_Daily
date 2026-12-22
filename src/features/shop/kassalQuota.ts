// Kassalapp's monthly quota, as the app meets it (docs/integrations/kassalapp.md → Monthly quota): the free plan has
// 10 000 calls a calendar month, and from 01.01.2027 a call over it is refused until the quota starts again at
// midnight on the 1st, Norwegian time. `food-search` then answers `error: 'monthly_quota_exceeded'`. The app says so,
// with that day, and asks nothing more of Kassalapp until then: every further call would be refused too. The memory
// is this tab's only (a reload asks once and learns it again); it is the server key's state, not the account's.
// Pure but for that one variable: scripts/verify-shop-quick.cjs runs it.
import { formatDate } from '../../shared/utils/dateFormat'

/** The error `food-search` answers with when Kassalapp names its monthly quota. */
export const KASSAL_QUOTA_ERROR = 'monthly_quota_exceeded'

/** Today on Oslo's calendar (yyyy-mm-dd): Kassalapp's month is Norway's, whatever zone the phone is in. '' when it cannot be read. */
export function quotaToday(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  } catch {
    return ''
  }
}

/** The day the quota starts again: the 1st of the month after `today` (both yyyy-mm-dd, Oslo). null for an unreadable day. */
export function quotaResetDay(today: string): string | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(today)
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2])
  if (month < 1 || month > 12) return null
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
}

/** What the owner reads, with the day as DD.MM.YYYY. */
export function quotaMessage(resetDay: string): string {
  return `Kassalapp’s quota for this month is used up. It starts again on ${formatDate(resetDay)}.`
}

/** What a Kassalapp read throws while the month's quota is used up: a screen shows its words and leaves out "Try again" (trying spends nothing and changes nothing until the reset day). */
export class KassalQuotaError extends Error {
  constructor(resetDay: string) {
    super(quotaMessage(resetDay))
    this.name = 'KassalQuotaError'
  }
}

let stoppedUntil: string | null = null

/** The day the quota starts again while it is known to be used up, else null (and the memory is cleared once that day has come). */
export function quotaStoppedUntil(today: string = quotaToday()): string | null {
  if (stoppedUntil && /^\d{4}-\d{2}-\d{2}$/.test(today) && today < stoppedUntil) return stoppedUntil
  stoppedUntil = null
  return null
}

/**
 * Reads a `food-search` answer for the quota error. When it is that answer the stop is remembered and the reset day
 * comes back; any other answer, or a day that cannot be read (then nothing is remembered), is null.
 */
export function noteQuotaAnswer(data: unknown, today: string = quotaToday()): string | null {
  const error = data !== null && typeof data === 'object' ? (data as { error?: unknown }).error : undefined
  if (error !== KASSAL_QUOTA_ERROR) return null
  stoppedUntil = quotaResetDay(today)
  return stoppedUntil
}
