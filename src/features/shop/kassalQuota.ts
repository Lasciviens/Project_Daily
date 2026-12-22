// Kassalapp's monthly quota, as the app meets it (docs/integrations/kassalapp.md → Monthly quota): the free plan has
// 10 000 calls a calendar month, and from 01.01.2027 a call over it is refused until the quota starts again at
// midnight on the 1st, Norwegian time. `food-search` then answers `error: 'monthly_quota_exceeded'`. The app says so,
// with that day, and stops asking Kassalapp — for six hours at most (QUOTA_RECHECK_MS), then the next read asks once
// more: in a used-up month that is one refused call, and a stop set by mistake can never last until the month's end.
// The stop is never set by a request whose own text holds the code (a search for those very words). The memory is
// this tab's only (a reload asks again); it is the server key's state, not the account's.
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

/** What a Kassalapp read throws while the month's quota is used up: a screen shows its words and leaves out "Try again" (the app asks again by itself once the stop ends, six hours at most). */
export class KassalQuotaError extends Error {
  constructor(resetDay: string) {
    super(quotaMessage(resetDay))
    this.name = 'KassalQuotaError'
  }
}

/** A stop lasts at most this long, then Kassalapp is asked again (the function decides anew what its answer means). */
export const QUOTA_RECHECK_MS = 6 * 3_600_000

/** Lower-case letters only: the code is looked for in what was asked whatever its case, spaces or underscores. */
const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z]/g, '')

let stopped: { resetDay: string; askAgainAt: number } | null = null

/**
 * The day the quota starts again while a stop holds, else null. A stop ends six hours after it was set, or when the
 * reset day has come, whichever is first; the memory is cleared then.
 */
export function quotaStoppedUntil(now: Date = new Date()): string | null {
  const today = quotaToday(now)
  if (stopped && now.getTime() < stopped.askAgainAt && /^\d{4}-\d{2}-\d{2}$/.test(today) && today < stopped.resetDay) return stopped.resetDay
  stopped = null
  return null
}

/**
 * Reads a `food-search` answer for the quota error. `asked` is the request's own text (what was searched or scanned).
 * When the answer's `error` is exactly the code, and what was asked does not itself hold the code, the stop is
 * remembered and the reset day comes back. Anything else is null and remembers nothing: another answer, a request for
 * the code's own words, or a day that cannot be read.
 */
export function noteQuotaAnswer(data: unknown, asked: unknown, now: Date = new Date()): string | null {
  const error = data !== null && typeof data === 'object' ? (data as { error?: unknown }).error : undefined
  if (error !== KASSAL_QUOTA_ERROR) return null
  if (typeof asked !== 'string' || lettersOf(asked).includes(lettersOf(KASSAL_QUOTA_ERROR))) return null
  const resetDay = quotaResetDay(quotaToday(now))
  if (!resetDay) return null
  stopped = { resetDay, askAgainAt: now.getTime() + QUOTA_RECHECK_MS }
  return resetDay
}
