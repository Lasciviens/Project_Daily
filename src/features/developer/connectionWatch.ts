// When a connection last worked, and whether it has stopped (migration 248's connections_status): pure rules, checked by
// scripts/verify-connection-watch.cjs. The database decides (connection_watch: the daily check reads the same function);
// here its answer is only checked and put into words.

/** The connections the daily check watches, by the database's own codes (a notice's `service` and the `card=` of its
 *  address are the same ones), and the check itself. */
export const WATCHED = ['google', 'icloud', 'trakt', 'apple_health', 'kobo', 'odin', 'tmdb', 'shop_prices', 'anthropic', 'daily_check'] as const
export type Watched = typeof WATCHED[number]
const isWatched = (c: unknown): c is Watched => (WATCHED as readonly unknown[]).includes(c)

export interface WatchedConnection {
  connection: Watched
  /** Null: set up, but no good run on record yet. */
  lastWorkedAt: string | null
  /** How many days it may be silent before the app says so. */
  silentDays: number
  stopped: boolean
}

/** One row as a card may show it; null when a field is not what it should be. */
export function watchedFromRow(r: Record<string, unknown>): WatchedConnection | null {
  if (!isWatched(r.connection) || typeof r.stopped !== 'boolean' || typeof r.silent_days !== 'number') return null
  const at = r.last_worked_at
  if (at !== null && !(typeof at === 'string' && Number.isFinite(Date.parse(at)))) return null
  return { connection: r.connection, lastWorkedAt: at, silentDays: r.silent_days, stopped: r.stopped }
}

/**
 * What a card's line says; null: no line (not watched, and the card knows nothing itself). `known` is the time the card
 * read for itself — the very column the database's answer comes from, and newer right after a Sync now: then that one
 * counts, and the connection has not stopped. `known: null` = the card knows it has never worked.
 */
export function lastWorked(row: WatchedConnection | undefined, known: string | null | undefined): { at: string | null; stopped: boolean } | null {
  const own = known ? Date.parse(known) : NaN
  const base = row?.lastWorkedAt ? Date.parse(row.lastWorkedAt) : NaN
  if (Number.isFinite(own) && !(base >= own)) return { at: known!, stopped: false }
  if (Number.isFinite(base)) return { at: row!.lastWorkedAt, stopped: row!.stopped }
  return row || known === null ? { at: null, stopped: false } : null
}

/** The card a notice's address names (`card=<code>`), or null: only one of the codes above, never the check itself. */
export function cardFromSearch(q: URLSearchParams): Watched | null {
  const c = q.get('card')
  return isWatched(c) && c !== 'daily_check' ? c : null
}
