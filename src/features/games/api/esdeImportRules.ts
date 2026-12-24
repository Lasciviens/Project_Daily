// The pure half of the ES-DE import, kept OUT of the edge function so it can
// actually be verified.
//
// `supabase/functions/esde-sync/index.ts` is a Deno function and, per this
// repo's deploy convention, is self-contained — it cannot import from `src/`.
// So this module is hand-mirrored INTO it, exactly the arrangement
// `googleTasksOutboxRules.ts` already established for the Google Tasks outbox:
// one file that a throwaway sucrase script can require and assert against, and
// one hand-kept copy in the function. **Change both together.**
//
// Deliberately import-free (no supabase client, no React) for that reason — a
// single live-client import anywhere in the graph is what makes a module
// unrequirable from a plain node script.
//
// What is here is what is easy to get silently wrong and impossible to notice
// from a green deploy: the local-wall-clock timestamp conversion, the 0-1 to
// 0-100 rating rescale, and the difference between an absent number and a zero.
//
// Contract: docs/games/screenscraper-integration.md §10.

export type Naive = { y: number; mo: number; d: number; h: number; mi: number; se: number }

/**
 * ES-DE writes "YYYYMMDDTHHMMSS". Its own "no value" is a string of zeros,
 * which `Date` would happily read as year 0 — treated as absent instead.
 */
export function parseEsdeTimestamp(raw: unknown): Naive | null {
  if (typeof raw !== 'string') return null
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(raw.trim())
  if (!m) return null
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number)
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null
  return { y, mo, d, h, mi, se }
}

/**
 * Resolves a local wall-clock time to a real instant in `timeZone`.
 *
 * ES-DE records no offset, so there is nothing to read off the string itself —
 * a hardcoded +01:00 would be wrong for half the year. Two-pass: guess the
 * instant assuming UTC, read what wall-clock time that instant maps to in the
 * target zone, correct by the difference, repeat once (the offset at the
 * corrected instant can differ from the offset at the guess on either side of
 * a DST transition). The true edge cases — a wall-clock time inside the hour
 * skipped forward, or repeated on fall-back — have no single correct answer by
 * construction and are out of scope, same as `phone-gateway`'s own copy.
 */
export function zonedWallTimeToUtcMs(y: number, mo: number, d: number, h: number, mi: number, se: number, timeZone: string): number {
  const offsetMsAt = (utcMs: number): number => {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    const parts: Record<string, string> = {}
    for (const p of dtf.formatToParts(new Date(utcMs))) if (p.type !== 'literal') parts[p.type] = p.value
    let hour = Number(parts.hour); if (hour === 24) hour = 0
    const asIfUTC = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second))
    return asIfUTC - utcMs
  }
  const guessUtc = Date.UTC(y, mo - 1, d, h, mi, se)
  const utc1 = guessUtc - offsetMsAt(guessUtc)
  return guessUtc - offsetMsAt(utc1)
}

export function esdeIso(raw: unknown, tz: string): string | null {
  const p = parseEsdeTimestamp(raw)
  return p ? new Date(zonedWallTimeToUtcMs(p.y, p.mo, p.d, p.h, p.mi, p.se, tz)).toISOString() : null
}

export function esdeDate(raw: unknown): string | null {
  const p = parseEsdeTimestamp(raw)
  if (!p) return null
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}`
}

/**
 * Absent and zero are different facts (§10): a missing `<playcount>` means
 * ES-DE wrote nothing, not that the game was launched zero times. Only a real,
 * finite, non-negative number survives.
 */
export function esdeInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}

export function esdeText(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t === '' ? null : t
}

export const isTrue = (v: unknown): boolean => v === true || v === 'true'

/**
 * ES-DE's `<rating>` is a 0-1 decimal; `game_platforms.rating` is 0-100 and
 * CHECKed to that range, so an out-of-range value is DROPPED rather than
 * clamped — clamping would invent a number nobody measured, and the CHECK
 * would reject the row anyway.
 */
export function esdeRating(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 1) return null
  return Math.round(n * 1000) / 10
}

/** ES-DE packs every genre into ONE comma-separated string (§9). */
export function esdeGenres(v: unknown): string[] | null {
  const raw = esdeText(v)
  if (!raw) return null
  const parts = raw.split(',').map(x => x.trim()).filter(Boolean)
  return parts.length > 0 ? parts : null
}

/**
 * The batch-local identity of an ES-DE entry. JSON, not a delimiter-joined
 * string: a ROM path is arbitrary user text and any separator picked by hand
 * is one filename away from colliding.
 */
export const esdeKey = (system: string, path: string): string => JSON.stringify([system, path])

// <esde-sync-mirror> — copied into supabase/functions/esde-sync/index.ts
// between the same markers, word for word apart from `export` and comments
// (scripts/verify-esde-import-rules.cjs compares the two). Change both.

/**
 * ES-DE's `<favorite>`, as the device sends it: an optional JSON boolean.
 * Absent (or null) means "not reported" and leaves the stored value alone;
 * anything that is not a real boolean is refused — the string "true" too,
 * because the device's own reader turns the XML text into a boolean first, so
 * a string here means a broken client, not a fact.
 */
export function esdeFavorite(v: unknown): boolean | null | 'invalid' {
  if (v === undefined || v === null) return null
  return typeof v === 'boolean' ? v : 'invalid'
}

/**
 * `games.esde_favorite` from its variants' `esde_favorite`: true if any
 * variant is a favorite, false if every variant that reported says no, null
 * when none reported — "never reported" is not the same claim as "not a
 * favorite". A brand-new game's single variant is its own roll-up.
 */
export function rollUpEsdeFavorite(values: (boolean | null | undefined)[]): boolean | null {
  let out: boolean | null = null
  for (const v of values) {
    if (v === true) return true
    if (v === false) out = false
  }
  return out
}

/** Upper bounds an entry is refused above (400): the database's integer, and text no real gamelist reaches. */
export const ESDE_MAX_PLAYCOUNT = 100000
export const ESDE_MAX_PLAYTIME = 2147483647
export const ESDE_TEXT_LIMITS: Record<string, number> = { system: 64, path: 1024, name: 500, desc: 20000, developer: 500, publisher: 500, genre: 500, players: 500 }

/**
 * Why one entry is refused, or null. A text field that is sent must be text
 * within its limit (counted in characters, as Postgres counts them); a play
 * figure must not pass its bound. An absent field is fine.
 */
export function esdeEntryProblem(g: Record<string, unknown>): string | null {
  for (const [field, max] of Object.entries(ESDE_TEXT_LIMITS)) {
    const v = g[field]
    if (v !== undefined && v !== null && (typeof v !== 'string' || [...v].length > max)) return `${field} must be text of at most ${max} characters`
  }
  const count = esdeInt(g.playcount)
  if (count !== null && count > ESDE_MAX_PLAYCOUNT) return `playcount is over ${ESDE_MAX_PLAYCOUNT}`
  const time = esdeInt(g.playtime)
  if (time !== null && time > ESDE_MAX_PLAYTIME) return `playtime is over ${ESDE_MAX_PLAYTIME} seconds`
  return null
}

/** What the device worked out about a ROM file: the file as it is and, for a ZIP holding one file, that file. */
export type EsdeRomHashes = { size: number; crc32: string; md5: string; sha1: string; content_size?: number; content_crc32?: string }
export const ESDE_HASH_KEYS = ['size', 'crc32', 'md5', 'sha1', 'content_size', 'content_crc32']

/**
 * An entry's optional `rom_hashes`, checked to the letter: whole sizes of zero or more, lower-case hex of the exact
 * length, both facts about a ZIP's content or neither, and no other key. The one other value is the word "clear": the
 * stored hashes are no longer this file's (it was replaced) and go. null = not sent (the stored value stays);
 * anything else is refused, as a bad favorite is. The answer is built anew from the checked fields.
 */
export function esdeRomHashes(v: unknown): EsdeRomHashes | 'clear' | null | 'invalid' {
  if (v === undefined || v === null) return null
  if (v === 'clear') return 'clear'
  if (typeof v !== 'object' || Array.isArray(v)) return 'invalid'
  const h = v as Record<string, unknown>
  if (Object.keys(h).some(k => !ESDE_HASH_KEYS.includes(k))) return 'invalid'
  const size = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
  const hex = (x: unknown, length: number): x is string => typeof x === 'string' && x.length === length && /^[0-9a-f]+$/.test(x)
  if (!size(h.size) || !hex(h.crc32, 8) || !hex(h.md5, 32) || !hex(h.sha1, 40)) return 'invalid'
  const own: EsdeRomHashes = { size: h.size, crc32: h.crc32, md5: h.md5, sha1: h.sha1 }
  if (h.content_size === undefined && h.content_crc32 === undefined) return own
  return size(h.content_size) && hex(h.content_crc32, 8) ? { ...own, content_size: h.content_size, content_crc32: h.content_crc32 } : 'invalid'
}

/** How far ahead of the server a last-played time may be before it is ignored. */
export const ESDE_FUTURE_SLACK_MS = 86400000

export type EsdeFigures = { esde_playcount?: number; esde_playtime_seconds?: number; esde_last_played?: string }

/**
 * The play figures one entry reports — ONLY those it sent, so an update never
 * blanks a figure ES-DE left out (absent means unchanged, as for favorite). A
 * last-played time more than a day ahead of the server is treated as absent
 * and flagged, so a crafted date can never become the game's last play.
 */
export function esdePlayFigures(g: Record<string, unknown>, tz: string, nowMs: number): { figures: EsdeFigures; futureLastPlayed: boolean } {
  const figures: EsdeFigures = {}
  const count = esdeInt(g.playcount)
  if (count !== null) figures.esde_playcount = count
  const time = esdeInt(g.playtime)
  if (time !== null) figures.esde_playtime_seconds = time
  const last = esdeIso(g.lastplayed, tz)
  let futureLastPlayed = false
  if (last !== null) {
    if (Date.parse(last) > nowMs + ESDE_FUTURE_SLACK_MS) futureLastPlayed = true
    else figures.esde_last_played = last
  }
  return { figures, futureLastPlayed }
}
// </esde-sync-mirror>

export type EsdeStatRow = {
  esde_playcount?: number | null
  esde_playtime_seconds?: number | null
  esde_last_played?: string | null
}

/**
 * The roll-up that 089's `games.esde_*` columns hold: sum play counts and
 * seconds across a game's variants, take the latest `last_played`.
 *
 * Summing is the only rule that cannot silently discard a real play session.
 * The result stays null when no variant reported anything — "never launched"
 * is not the same claim as "ES-DE recorded 0 launches", and only the second
 * would be a fact we were actually told.
 */
export function rollUpEsdeStats(rows: EsdeStatRow[]): Required<EsdeStatRow> {
  let esde_playcount: number | null = null
  let esde_playtime_seconds: number | null = null
  let esde_last_played: string | null = null
  for (const r of rows) {
    if (r.esde_playcount != null) esde_playcount = (esde_playcount ?? 0) + Number(r.esde_playcount)
    if (r.esde_playtime_seconds != null) esde_playtime_seconds = (esde_playtime_seconds ?? 0) + Number(r.esde_playtime_seconds)
    if (r.esde_last_played && (!esde_last_played || r.esde_last_played > esde_last_played)) esde_last_played = r.esde_last_played
  }
  return { esde_playcount, esde_playtime_seconds, esde_last_played }
}
