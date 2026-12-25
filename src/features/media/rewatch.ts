import { formatDate } from '../../shared/utils/dateFormat'

// Watching a title again (149's rewatch round), in plain words. "Round" is the code's and the database's word; a screen
// says "Rewatching · 2nd time". Pure (scripts/verify-media-place.cjs).

export interface Rewatch {
  /** Which time this is: 2 = the second. */
  time: number
  /** When it started; a watch since then counts for it. */
  startedAt: string | null
}

/** The one rule for "is this a rewatch": on Watching (or Paused) with a round under way. */
export function rewatchOf(e: { status: string; rewatch_round?: number | null; rewatch_started_at?: string | null } | null | undefined): Rewatch | null {
  return e && (e.status === 'watching' || e.status === 'paused') && e.rewatch_round ? { time: e.rewatch_round, startedAt: e.rewatch_started_at ?? null } : null
}

/** "2nd time", "3rd time", "11th time", "21st time". */
export function nthTime(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${teen ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'} time`
}

export const rewatchingWords = (time: number) => `Rewatching · ${nthTime(time)}`

/** What starting one says; `from`: a pass already under way was picked up there. */
export const rewatchStartedWords = (time: number, from: string | null) => `${rewatchingWords(time)}${from ? ` · since ${formatDate(from)}` : ''}`
