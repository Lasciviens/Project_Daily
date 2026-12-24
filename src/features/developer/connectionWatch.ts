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
 * What a card's line says; null: no line (not watched, and the card knows nothing itself). The database's answer is the
 * one that counts: it knows of the calendar, the change or the run that failed. `known`, the time the card reads for
 * itself, stands in only where there is no answer. `known: null` = the card knows it has never worked.
 */
export function lastWorked(row: WatchedConnection | undefined, known: string | null | undefined): { at: string | null; stopped: boolean } | null {
  if (row) return { at: row.lastWorkedAt, stopped: row.stopped }
  if (known === null) return { at: null, stopped: false }
  return known && Number.isFinite(Date.parse(known)) ? { at: known, stopped: false } : null
}

/** The syncs of which a part can fail while the rest goes on: "stopped" would say too much. */
const IN_PARTS: ReadonlySet<Watched> = new Set(['google', 'icloud', 'trakt'])
/** The line's words, before the time. */
export function lineWords(connection: Watched, stopped: boolean): string {
  return !stopped ? 'Last worked' : IN_PARTS.has(connection) ? 'Not fully synced since' : 'Stopped · last worked'
}

/** The card a notice's address names (`card=<code>`), or null: only one of the codes above, never the check itself. */
export function cardFromSearch(q: URLSearchParams): Watched | null {
  const c = q.get('card')
  return isWatched(c) && c !== 'daily_check' ? c : null
}
