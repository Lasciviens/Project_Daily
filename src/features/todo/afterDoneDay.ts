// The day a task that repeats after done (256) would be back, for the item screen's line — the database works out the real one
// (after_done_day; verify-db-after-done compares the two). Pure.
import type { AfterDone } from './afterDone'

/** What "After done" starts with when it is picked. */
export const AFTER_DONE_FIRST: AfterDone = { every: 4, unit: 'week' }

const pad = (n: number) => String(n).padStart(2, '0')

/** The day it comes back when it is done on `day` (yyyy-MM-dd): a month that is too short ends on its last day. */
export function backOnDay(day: string, { every, unit }: AfterDone): string {
  const [y, m, d] = day.split('-').map(Number)
  if (unit !== 'month') {
    const at = new Date(Date.UTC(y, m - 1, d + every * (unit === 'week' ? 7 : 1)))
    return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`
  }
  const first = new Date(Date.UTC(y, m - 1 + every, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`
}
