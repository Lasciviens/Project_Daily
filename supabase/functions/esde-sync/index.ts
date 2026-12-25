// esde-sync — the Android handheld (the Odin 3 since 21.12.2026; the RP6
// before it) syncs its EmulationStation-DE library here. Actions (body.action):
//   import_esde_games (the default) — a batch of ≤150 gamelist entries: creates
//     new games, updates play figures and the favorite flag of known ones; a new
//     file of a game the library already has (same title, same system) becomes
//     one more variant of that game instead of a second copy (owner, 23.12.2026:
//     "If there is a duplicate it should match and merge with the one comes from
//     Odin syncs") — unless that game has a file of the Odin's already: two
//     files the Odin sent stay two games (owner, 25.12.2026: "If Odin has sent
//     duplicate it should stay as duplicate and do not merge it."); an entry may bring the size and hashes of its file (247),
//     kept on the variant for ScreenScraper's lookups;
//   inventory  — one page (500) of the variants the board already has;
//   play_queue — the board's Play Queue, one ES-DE variant per game;
//   report_run — the device's log line for one sync run (esde_sync_runs, 240).
// Nothing here uploads a picture or deletes a game: the retired
// esde-media-sync / esde-content-sync functions did that (owner, 21.12.2026:
// "It should not upload images we can remove that one").
//
// DELIBERATELY ITS OWN FUNCTION, not an action on phone-gateway: that
// gateway is the iPhone's entry point (Shortcuts / Scriptable) and carries the
// iPhone's own device secret. A different physical device, with a different
// secret and a different lifecycle, gets its own door — revoking one must
// never revoke the other.
//
// Authenticates by a static, revocable device secret (x-esde-secret ===
// ESDE_SYNC_SECRET), acts as the single user (HEVY_USER_ID) SERVER-SIDE via
// the service-role key. Deploy with "Enforce JWT Verification" OFF — the
// secret is not a Supabase JWT, same pattern as hevy-sync /
// health-export-webhook. The service-role key NEVER leaves the server.
// Self-contained (no _shared imports), per this repo's deploy convention.
//
// Payload contract, what the device must not send, and the per-field mapping:
// docs/games/screenscraper-integration.md §10. Keyed by migration 093's
// partial unique index on (user_id, esde_system, esde_path).
//
// ⚠ The pure field/timestamp/roll-up logic below is HAND-MIRRORED from
// src/features/games/api/esdeImportRules.ts, which is where it is actually
// verified (scripts/verify-esde-import-rules.cjs, which also compares the two
// favorite functions below with their source word for word). A Deno
// function cannot import from src/, hence two copies — the same arrangement
// googleTasksOutboxRules.ts already uses for the Google Tasks outbox.
// **Change one, change the other**, and re-run the verify script.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'

// <supabase-keys>
// Supabase's new API keys (sb_secret_… / sb_publishable_…) arrive as JSON
// dictionaries keyed by name; the legacy JWT keys are the fallback until the
// owner switches them off (docs/backend/environment.md). Same in every
// function (scripts/verify-supabase-keys.cjs).
function supabaseKey(newVar: string, legacyVar: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(newVar) ?? '{}') as Record<string, unknown>
    const key = keys.default ?? Object.values(keys)[0]
    if (typeof key === 'string' && key) return key
  } catch { /* not set or not JSON: the legacy key */ }
  return Deno.env.get(legacyVar) ?? ''
}
const serviceKey = () => supabaseKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
const publishableKey = () => supabaseKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
// </supabase-keys>

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-esde-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

type AnyRecord = Record<string, unknown>

// A failure answers with a short stage code only; the detail (a Postgres code
// and message, never a secret or a header) goes to the function's own log.
function serverError(stage: string, detail: unknown): Response {
  const d = (typeof detail === 'object' && detail !== null ? detail : {}) as { code?: unknown; message?: unknown }
  console.error(`esde-sync ${stage} failed: ${String(d.code ?? '')} ${String(d.message ?? detail).slice(0, 300)}`)
  return json({ status: 'server_error', error: stage }, 500)
}

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  serviceKey(),
)

const MAX_BATCH = 150
const SOURCE = 'esde'

// ─── Time ────────────────────────────────────────────────────────────────────
// ES-DE writes local wall-clock time with no offset, so resolving it needs the
// device's zone and a DST-safe conversion — never a hardcoded offset. Same
// two-pass technique phone-gateway's import_body_composition uses: guess the
// instant assuming UTC, read what wall-clock time that instant maps to in the
// target zone, correct by the difference, repeat once (the offset at the
// corrected instant can differ from the offset at the guess on either side of
// a transition). Hand-duplicated here because edge functions are deliberately
// self-contained in this repo; keep both copies in step.
function zonedWallTimeToUtcMs(y: number, mo: number, d: number, h: number, mi: number, se: number, timeZone: string): number {
  const offsetMsAt = (utcMs: number): number => {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    const parts: AnyRecord = {}
    for (const p of dtf.formatToParts(new Date(utcMs))) if (p.type !== 'literal') parts[p.type] = p.value
    let hour = Number(parts.hour); if (hour === 24) hour = 0
    const asIfUTC = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second))
    return asIfUTC - utcMs
  }
  const guessUtc = Date.UTC(y, mo - 1, d, h, mi, se)
  const utc1 = guessUtc - offsetMsAt(guessUtc)
  return guessUtc - offsetMsAt(utc1)
}

function isValidTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

type Naive = { y: number; mo: number; d: number; h: number; mi: number; se: number }

// "YYYYMMDDTHHMMSS". ES-DE's own "no value" is a string of zeros, which Date
// would happily read as year 0 — treated as absent instead.
function parseEsdeTimestamp(raw: unknown): Naive | null {
  if (typeof raw !== 'string') return null
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(raw.trim())
  if (!m) return null
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number)
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null
  return { y, mo, d, h, mi, se }
}

const esdeIso = (raw: unknown, tz: string): string | null => {
  const p = parseEsdeTimestamp(raw)
  return p ? new Date(zonedWallTimeToUtcMs(p.y, p.mo, p.d, p.h, p.mi, p.se, tz)).toISOString() : null
}

const esdeDate = (raw: unknown): string | null => {
  const p = parseEsdeTimestamp(raw)
  if (!p) return null
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}`
}

// ─── Field readers ───────────────────────────────────────────────────────────
// Absent and zero are different facts (§10): a missing <playcount> means ES-DE
// wrote nothing, not that the game was launched zero times.
const esdeInt = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}
const esdeText = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t === '' ? null : t
}
const isTrue = (v: unknown): boolean => v === true || v === 'true'

// <esde-sync-mirror> — hand-mirrored from src/features/games/api/esdeImportRules.ts,
// word for word apart from `export` and comments
// (scripts/verify-esde-import-rules.cjs compares the two). Change both.

/**
 * ES-DE's `<favorite>`, as the device sends it: an optional JSON boolean.
 * Absent (or null) means "not reported" and leaves the stored value alone;
 * anything that is not a real boolean is refused — the string "true" too,
 * because the device's own reader turns the XML text into a boolean first, so
 * a string here means a broken client, not a fact.
 */
function esdeFavorite(v: unknown): boolean | null | 'invalid' {
  if (v === undefined || v === null) return null
  return typeof v === 'boolean' ? v : 'invalid'
}

/**
 * `games.esde_favorite` from its variants' `esde_favorite`: true if any
 * variant is a favorite, false if every variant that reported says no, null
 * when none reported — "never reported" is not the same claim as "not a
 * favorite". A brand-new game's single variant is its own roll-up.
 */
function rollUpEsdeFavorite(values: (boolean | null | undefined)[]): boolean | null {
  let out: boolean | null = null
  for (const v of values) {
    if (v === true) return true
    if (v === false) out = false
  }
  return out
}

/** Upper bounds an entry is refused above (400): the database's integer, and text no real gamelist reaches. */
const ESDE_MAX_PLAYCOUNT = 100000
const ESDE_MAX_PLAYTIME = 2147483647
const ESDE_TEXT_LIMITS: Record<string, number> = { system: 64, path: 1024, name: 500, desc: 20000, developer: 500, publisher: 500, genre: 500, players: 500 }

/**
 * Why one entry is refused, or null. A text field that is sent must be text
 * within its limit (counted in characters, as Postgres counts them); a play
 * figure must not pass its bound. An absent field is fine.
 */
function esdeEntryProblem(g: Record<string, unknown>): string | null {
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
type EsdeRomHashes = { size: number; crc32: string; md5: string; sha1: string; content_size?: number; content_crc32?: string }
const ESDE_HASH_KEYS = ['size', 'crc32', 'md5', 'sha1', 'content_size', 'content_crc32']

/**
 * An entry's optional `rom_hashes`, checked to the letter: whole sizes of zero or more, lower-case hex of the exact
 * length, both facts about a ZIP's content or neither, and no other key. The one other value is the word "clear": the
 * stored hashes are no longer this file's (it was replaced) and go. null = not sent (the stored value stays);
 * anything else is refused, as a bad favorite is. The answer is built anew from the checked fields.
 */
function esdeRomHashes(v: unknown): EsdeRomHashes | 'clear' | null | 'invalid' {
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
const ESDE_FUTURE_SLACK_MS = 86400000

type EsdeFigures = { esde_playcount?: number; esde_playtime_seconds?: number; esde_last_played?: string }

/**
 * The play figures one entry reports — ONLY those it sent, so an update never
 * blanks a figure ES-DE left out (absent means unchanged, as for favorite). A
 * last-played time more than a day ahead of the server is treated as absent
 * and flagged, so a crafted date can never become the game's last play.
 */
function esdePlayFigures(g: Record<string, unknown>, tz: string, nowMs: number): { figures: EsdeFigures; futureLastPlayed: boolean } {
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

// <auto-playing> — hand-mirrored from src/features/games/gameStats.ts
// (AUTO_PLAYING_SECONDS, shouldAutoMarkPlaying); the verify script compares
// them. Half an hour of recorded play means a game is not sitting in a
// backlog. ONLY from 'backlog', the default nothing chose: 'completed',
// 'dropped' and 'wishlist' are statements the user made, and a sync must never
// argue with one. Thirty minutes, not the first launch: booting a ROM to check
// it runs is the most common thing that happens in a retro library.
const AUTO_PLAYING_SECONDS = 30 * 60

function shouldAutoMarkPlaying(status: string | null | undefined, seconds: number | null | undefined): boolean {
  return status === 'backlog' && (seconds ?? 0) >= AUTO_PLAYING_SECONDS
}
// </auto-playing>

// ES-DE's <rating> is a 0-1 decimal; game_platforms.rating is 0-100 and CHECKed
// to that range, so a malformed value is dropped rather than clamped into a
// number nobody measured.
const esdeRating = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 1) return null
  return Math.round(n * 1000) / 10
}

// <esde-title-match>
// GENERATED from src/features/games/api/esdeTitleMatch.ts by scripts/sync-esde-title-shared.mjs.
// Do not edit here — edit the source and re-run the script.
/** A title longer than this is never compared: the tag pattern below is slow on a long run of unclosed brackets. */
const TITLE_MATCH_MAX = 300

/**
 * "The Legend of Zelda: Ocarina of Time (USA) [!]" → "legend of zelda ocarina of time".
 * '' means "never the same as anything": a title over 300 characters, one that is only tags or symbols, and one
 * with a letter the rule cannot fold to a–z (ゼルダ, Ω, ø) — dropping such letters would make "ドラゴンクエスト III"
 * and "ファイナルファンタジー III" both read "iii".
 */
function normalizeTitle(title: string): string {
  if (title.length > TITLE_MATCH_MAX) return ''
  const folded = title
    // Before NFKD, which would spell ™ out as the letters "TM".
    .replace(/[™®©]/g, '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
  if (/[^a-z\P{L}]/u.test(folded)) return ''
  return folded
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(the|a|an) /, '')
    .trim()
}

/**
 * A copy that is not the original game, by its bracket tags: a hack, homebrew, an aftermarket or pirate release, an
 * unlicensed one ("Unl"), a prototype ("Proto"), a beta, a demo or a sample. Such a title is never matched to the
 * original automatically — not by the sync, not as a "sure" duplicate (the lead's decision, 24.12.2026); it still
 * reads as the same title in the ordinary Duplicates group, where the owner compares one pair at a time. Region,
 * revision, disc and translation tags are not on this list: those are the same game.
 */
const OFFSHOOT_TAG = /\b(?:hack(?:ed)?|homebrew|aftermarket|pirate[d]?|unl|unlicensed|proto(?:type)?|beta|demo|sample)\d*\b/i
function isOffshootTitle(title: string): boolean {
  if (title.length > TITLE_MATCH_MAX) return false
  const tags = title.match(/[([{][^)\]}]*[)\]}]/g) ?? []
  return tags.some(tag => OFFSHOOT_TAG.test(tag))
}

/** A system as anyone wrote it ("snes", "SNES", "Wii U") → lower-case letters and digits. */
function titleMatchSystem(system: unknown): string {
  return typeof system === 'string' ? system.toLowerCase().replace(/[^a-z0-9]/g, '') : ''
}

interface TitleMatchGame { id: unknown; title: unknown; library: unknown; play_status: unknown }
interface TitleMatchVariant { game_id: unknown; system: unknown; esde_system: unknown; esde_path: unknown; esde_favorite: unknown }
/** What the sync does with one file it has not seen: `attach` it to an existing game as one more variant, or `create` a game for it. */
type TitleMatchPlan = { do: 'attach'; gameId: string } | { do: 'create' }

/**
 * For each new file: which of the account's OWN games receives it. The title and the system come from the device and
 * are input: they only ever choose among `games` (the caller reads those for one account) — nothing of them is
 * written by this choice.
 *
 * A game matches when it is a retro game that is not hidden, its title reads the same after `normalizeTitle`, and one
 * of its variants is on the same system (the ES-DE folder, or the name the variant carries). Exactly one match that
 * has no file of the Odin on that system yet → attach. Anything else → create.
 * Two files the Odin sent are two games, also in one batch (owner, 25.12.2026: "News about duplicate. If Odin has sent
 * duplicate it should stay as duplicate and do not merge it."). A file is the Odin's when its favorite flag was reported
 * (240): the earlier handheld's never was. A title that normalizes to
 * nothing (only tags or symbols, a letter the rule cannot fold to a–z, over 300 characters) never matches, and
 * neither does a hack, prototype, beta or the like (`isOffshootTitle`) — as the new file or as the game in the library.
 */
function planTitleMatches(
  entries: readonly { system: string; name: string }[],
  games: readonly TitleMatchGame[],
  variants: readonly TitleMatchVariant[],
): TitleMatchPlan[] {
  const systemsOf = new Map<string, Set<string>>()
  const odinHas = new Set<string>()
  const place = (gameId: string, system: string) => JSON.stringify([gameId, system])
  for (const v of variants) {
    if (typeof v.game_id !== 'string') continue
    const set = systemsOf.get(v.game_id) ?? new Set<string>()
    const fromOdin = typeof v.esde_path === 'string' && v.esde_path !== '' && v.esde_favorite != null
    for (const s of [titleMatchSystem(v.esde_system), titleMatchSystem(v.system)]) {
      if (!s) continue
      set.add(s)
      if (fromOdin) odinHas.add(place(v.game_id, s))
    }
    systemsOf.set(v.game_id, set)
  }
  const byTitle = new Map<string, string[]>()
  for (const g of games) {
    if (typeof g.id !== 'string' || typeof g.title !== 'string') continue
    if (g.library !== 'retro' || g.play_status === 'hidden' || isOffshootTitle(g.title)) continue
    const title = normalizeTitle(g.title)
    if (!title) continue
    const list = byTitle.get(title)
    if (list) list.push(g.id); else byTitle.set(title, [g.id])
  }
  return entries.map((e): TitleMatchPlan => {
    const title = normalizeTitle(e.name), system = titleMatchSystem(e.system)
    if (!title || !system || isOffshootTitle(e.name)) return { do: 'create' }
    const found = (byTitle.get(title) ?? []).filter(id => systemsOf.get(id)?.has(system))
    if (found.length !== 1 || odinHas.has(place(found[0], system))) return { do: 'create' }
    // From here on this game has its file: the next one of the same title in this batch is another copy.
    odinHas.add(place(found[0], system))
    return { do: 'attach', gameId: found[0] }
  })
}
// </esde-title-match>

// favorite, romHashes: null = not reported, so the stored value is left as it is.
type Entry = { system: string; path: string; name: string; favorite: boolean | null; romHashes: EsdeRomHashes | 'clear' | null; raw: AnyRecord }

// The batch-local identity of an ES-DE entry. JSON, not a delimiter-joined
// string: a ROM path is arbitrary user text and any separator picked by hand
// is one filename away from colliding.
const keyOf = (system: string, path: string) => JSON.stringify([system, path])

/**
 * Validates the WHOLE batch before anything is written, so a rejected batch
 * that is fixed and re-sent cannot double-apply. Errors are keyed by the
 * entry's index in `games`.
 */
function validateBatch(body: AnyRecord): { ok: true; entries: Entry[]; tz: string } | { ok: false; errors: AnyRecord } {
  const tz = esdeText(body.timezone) ?? 'Europe/Oslo'
  if (!isValidTimeZone(tz)) return { ok: false, errors: { timezone: `Unknown IANA time zone "${tz}"` } }

  const list = body.games
  if (!Array.isArray(list) || list.length === 0) return { ok: false, errors: { games: 'games must be a non-empty array' } }
  if (list.length > MAX_BATCH) return { ok: false, errors: { games: `Batch too large (${list.length} > ${MAX_BATCH})` } }

  const errors: AnyRecord = {}
  const entries: Entry[] = []
  const seen = new Set<string>()
  list.forEach((g: AnyRecord, i: number) => {
    const system = esdeText(g?.system), path = esdeText(g?.path), name = esdeText(g?.name)
    if (!system) { errors[i] = 'system is required'; return }
    if (!path) { errors[i] = 'path is required'; return }
    if (!name) { errors[i] = 'name is required'; return }
    const favorite = esdeFavorite(g.favorite)
    if (favorite === 'invalid') { errors[i] = 'favorite must be true or false when sent'; return }
    const romHashes = esdeRomHashes(g.rom_hashes)
    if (romHashes === 'invalid') { errors[i] = 'rom_hashes must hold size, crc32, md5 and sha1 (and content_size with content_crc32), nothing else, or be "clear"'; return }
    const problem = esdeEntryProblem(g)
    if (problem) { errors[i] = problem; return }
    // A key repeated inside one batch would make the batch's outcome depend on
    // statement order — reject it rather than silently last-wins.
    const key = keyOf(system, path)
    if (seen.has(key)) { errors[i] = `duplicate (system, path) within this batch: ${system} ${path}`; return }
    seen.add(key)
    entries.push({ system, path, name, favorite, romHashes, raw: g })
  })

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, entries, tz }
}

/**
 * Metadata, written on CREATE ONLY — see the handler's own note on why an
 * update never touches it.
 *
 * `games.rating` is deliberately absent: that is the USER's own 0-10 score and
 * nothing external ever writes it (doc §7). ES-DE's rating goes to
 * game_platforms.rating, on that column's own 0-100 scale.
 */
function gameMetadata(e: Entry): AnyRecord {
  const g = e.raw
  const genre = esdeText(g.genre)
  const released = parseEsdeTimestamp(g.releasedate)
  return {
    title: e.name,
    description: esdeText(g.desc),
    developer: esdeText(g.developer),
    publisher: esdeText(g.publisher),
    players: esdeText(g.players),
    // ES-DE packs every genre into ONE comma-separated string (doc §9).
    genres: genre ? genre.split(',').map(x => x.trim()).filter(Boolean) : null,
    release_year: released ? released.y : null,
    external_source: SOURCE,
  }
}

/**
 * The roll-up that 089's `games.esde_*` columns hold: sum play counts and
 * seconds across a game's variants, take the latest last_played. Summing is
 * the only rule that cannot silently discard a real play session. Stays null
 * when no variant reported anything — "never launched" is not the same claim
 * as "ES-DE recorded 0 launches", and only the second would be a fact.
 */
type VariantPlay = { esde_playcount: number | null; esde_playtime_seconds: number | null; esde_last_played: string | null }
function rollUp(rows: VariantPlay[]): VariantPlay {
  let count: number | null = null, seconds: number | null = null, last: string | null = null
  for (const r of rows) {
    if (r.esde_playcount != null) count = (count ?? 0) + Number(r.esde_playcount)
    if (r.esde_playtime_seconds != null) seconds = (seconds ?? 0) + Number(r.esde_playtime_seconds)
    if (r.esde_last_played && (!last || r.esde_last_played > last)) last = r.esde_last_played
  }
  return { esde_playcount: count, esde_playtime_seconds: seconds, esde_last_played: last }
}

/** Bounded concurrency — 150 at once would open 150 sockets. */
async function inChunks<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn))
}

// Constant-time secret check (security review 26.10.2026): both sides are
// hashed to the same length first, so the answer time shows neither the
// secret's length nor how much of it matched. Never log either value.
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [a, b] = await Promise.all([hash(given), hash(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/**
 * The account's own games a new file could belong to: retro, not hidden, with
 * the same normalized title as one of the entries — and those games' variants
 * (the system is decided by planTitleMatches). The device's titles are only
 * compared here, never written. Every read is scoped to the configured account.
 */
async function titleCandidates(userId: string, entries: Entry[]): Promise<
  { ok: true; games: TitleMatchGame[]; variants: TitleMatchVariant[] } | { ok: false; stage: string; error: unknown }> {
  const wanted = new Set(entries.map(e => normalizeTitle(e.name)).filter(Boolean))
  const games: TitleMatchGame[] = []
  const variants: TitleMatchVariant[] = []
  if (wanted.size === 0) return { ok: true, games, variants }
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('games')
      .select('id, title, library, play_status')
      .eq('user_id', userId).eq('library', 'retro').neq('play_status', 'hidden')
      .order('id', { ascending: true }).range(from, from + 999)
    if (error) return { ok: false, stage: 'title_lookup', error }
    for (const g of data ?? []) if (typeof g.title === 'string' && wanted.has(normalizeTitle(g.title))) games.push(g)
    if ((data ?? []).length < 1000 || from >= 50000) break
  }
  const ids = games.map(g => String(g.id))
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('game_platforms')
      .select('game_id, system, esde_system, esde_path, esde_favorite')
      .eq('user_id', userId).in('game_id', ids.slice(i, i + 100))
    if (error) return { ok: false, stage: 'title_variants', error }
    variants.push(...(data ?? []))
  }
  return { ok: true, games, variants }
}

// ─── import_esde_games ─────────────────────────────────────────────────────────
async function importGames(body: AnyRecord, userId: string): Promise<Response> {
  const parsed = validateBatch(body)
  if (!parsed.ok) return json({ status: 'validation_error', errors: parsed.errors }, 400)
  const { entries, tz } = parsed
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()

  // `hidden` is ES-DE's own "don't show me this" flag — no reason to import
  // a row the user already hid on the device.
  const kept = entries.filter(e => !isTrue(e.raw.hidden))
  let skipped = entries.length - kept.length
  if (kept.length === 0) {
    return json({ status: 'ok', batch: esdeInt(body.batch), received: entries.length, created: 0, new_games: 0, attached: 0, updated: 0, skipped, flagged: 0, ignored_last_played: 0 })
  }
  const played = new Map(kept.map(e => [e, esdePlayFigures(e.raw, tz, nowMs)]))
  const ignoredLastPlayed = [...played.values()].filter(f => f.futureLastPlayed).length

  // Bound lookup URLs: 150 long Switch paths can exceed the REST API's
  // 16 KB URL limit. Finish every lookup before starting any writes.
  const byKey = new Map<string, AnyRecord>()
  for (let offset = 0; offset < kept.length; offset += 20) {
    const chunk = kept.slice(offset, offset + 20)
    const { data: existingRows, error: selErr } = await supabase
      .from('game_platforms')
      .select('id, game_id, esde_system, esde_path')
      .eq('user_id', userId)
      .in('esde_path', chunk.map(e => e.path))
    if (selErr) return serverError('existing_lookup', selErr)
    for (const r of existingRows ?? []) byKey.set(keyOf(r.esde_system, r.esde_path), r)
  }

  // An entry that only brings (or clears) its file's hashes changes nothing else: no new
  // game for a file the board does not have, no sync time, no roll-up (the
  // device sends those apart, after the play figures).
  const onlyHashes = (e: Entry) => e.romHashes !== null && e.favorite === null && !isTrue(e.raw.broken)
    && Object.keys(played.get(e)!.figures).length === 0
  const unknown = kept.filter(e => !byKey.has(keyOf(e.system, e.path)))
  const newOnes = unknown.filter(e => !onlyHashes(e))
  skipped += unknown.length - newOnes.length
  const updates = kept.filter(e => byKey.has(keyOf(e.system, e.path)))

  // ── New files. A file of a game the library already has (same title, same
  //    system, exactly one such game, none of the Odin's files on it yet)
  //    becomes one more variant of it. Anything else gets its own game: two
  //    files the Odin sent stay two games (owner, 25.12.2026). Ids are generated here rather than
  //    read back, so nothing depends on a multi-row insert returning in
  //    insertion order. ──
  // Games that got a variant here without being made by their own entry: their
  // play figures are rolled up below, like an updated game's.
  const attachedGameIds = new Set<string>()
  let newGames = 0
  if (newOnes.length > 0) {
    const found = await titleCandidates(userId, newOnes)
    if (!found.ok) return serverError(found.stage, found.error)
    // A file this same request reports for the first time (the RP6's, now on the Odin) is the Odin's too, though its
    // favorite flag is only written below.
    const reportedNow = new Set(updates.filter(e => e.favorite !== null).map(e => keyOf(e.system, e.path)))
    const variants = found.variants.map(v => (reportedNow.has(keyOf(String(v.esde_system), String(v.esde_path))) ? { ...v, esde_favorite: v.esde_favorite ?? false } : v))
    const plans = planTitleMatches(newOnes.map(e => ({ system: e.system, name: e.name })), found.games, variants)

    const gameRows: AnyRecord[] = []
    const platformRows: AnyRecord[] = []
    newOnes.forEach((e, i) => {
      const plan = plans[i]
      const { figures } = played.get(e)!
      const stats = {
        esde_playcount: figures.esde_playcount ?? null,
        esde_playtime_seconds: figures.esde_playtime_seconds ?? null,
        esde_last_played: figures.esde_last_played ?? null,
        synced_at: now,
      }
      const broken = isTrue(e.raw.broken)
      // The game this file belongs to: one that exists (its id comes from the
      // account's own rows) or a new one. The device's title only chose it.
      const ownGame = plan.do === 'create'
      const gameId = plan.do === 'attach' ? plan.gameId : crypto.randomUUID()
      if (ownGame) {
        gameRows.push({
          id: gameId, user_id: userId,
          ...gameMetadata(e),
          esde_playcount: stats.esde_playcount,
          esde_playtime_seconds: stats.esde_playtime_seconds,
          esde_last_played: stats.esde_last_played,
          esde_favorite: rollUpEsdeFavorite([e.favorite]),
          synced_at: now,
          needs_review: broken,
          // A new game starts in the backlog; with half an hour already played it
          // is not sitting there (the same rule as an update's, below).
          ...(shouldAutoMarkPlaying('backlog', stats.esde_playtime_seconds) ? { play_status: 'playing' } : {}),
        })
      } else {
        attachedGameIds.add(gameId)
      }
      platformRows.push({
        user_id: userId, game_id: gameId,
        // The display value starts as the device's folder name and is the
        // user's to rename from then on; esde_system is what the key uses.
        system: e.system, esde_system: e.system, esde_path: e.path,
        // The variant that makes a game IS its primary one. Leaving this false
        // (the column default) is what left the whole imported library with no
        // primary variant, which the UI reads as "which system is this game
        // on?" having no answer and Needs Review flags on its own. A variant
        // added to a game that exists never takes the primary place: that
        // game's chosen primary is not the sync's to touch.
        is_primary_variant: ownGame,
        rating: esdeRating(e.raw.rating),
        release_date: esdeDate(e.raw.releasedate),
        external_source: SOURCE,
        needs_review: broken,
        esde_favorite: e.favorite,
        ...(e.romHashes && e.romHashes !== 'clear' ? { esde_rom_hashes: e.romHashes } : {}),
        ...stats,
      })
    })
    newGames = gameRows.length
    if (gameRows.length > 0) {
      const { error: gErr } = await supabase.from('games').insert(gameRows)
      if (gErr) return serverError('games_insert', gErr)
    }
    const { error: pErr } = await supabase.from('game_platforms').insert(platformRows)
    if (pErr) {
      // Take the just-made games back out: the lookup above finds a game by
      // its variant, so a retry would otherwise make a second game for each,
      // and the first would stay with no variant at all.
      const ids = gameRows.map(g => String(g.id))
      if (ids.length > 0) {
        const { error: undoErr } = await supabase.from('games').delete().eq('user_id', userId).in('id', ids)
        if (undoErr) console.error(`esde-sync games_cleanup failed: ${String(undoErr.code ?? '')} ${String(undoErr.message ?? '').slice(0, 300)}`)
      }
      return serverError('game_platforms_insert', pErr)
    }
  }

  // ── Update: play statistics ONLY — and only the figures that were sent. ──
  // ES-DE owns play stats; the user owns their library. Re-writing
  // title/description/genres on every push would silently undo their own
  // curation — the same shape as the Hevy body-measurement overwrite
  // incident. Metadata is a create-time fact here; ScreenScraper is the
  // provider that fills gaps later. A figure ES-DE left out is not a zero:
  // it stays as it is, like an unsent favorite.
  // The first failure of the parallel writes below (a holder, so TypeScript sees the closures' writes).
  const failed: { failure: { stage: string; error: unknown } | null } = { failure: null }
  await inChunks(updates, 10, async (e) => {
    const row = byKey.get(keyOf(e.system, e.path))!
    const patch: AnyRecord = onlyHashes(e) ? {} : { ...played.get(e)!.figures, synced_at: now }
    if (e.romHashes) patch.esde_rom_hashes = e.romHashes === 'clear' ? null : e.romHashes
    if (isTrue(e.raw.broken)) patch.needs_review = true
    // Not sent = not reported: the stored flag stays.
    if (e.favorite !== null) patch.esde_favorite = e.favorite
    const { error } = await supabase.from('game_platforms').update(patch).eq('id', row.id).eq('user_id', userId)
    if (error && !failed.failure) failed.failure = { stage: 'game_platforms_update', error }
  })
  if (failed.failure) return serverError(failed.failure.stage, failed.failure.error)

  // ── Roll up onto games, only where there is something to roll up. A
  //    single-variant game's roll-up is the row just written, so the 1125
  //    games measured in doc §9 cost nothing extra here. ──
  const updatedGameIds = [...new Set([...updates.filter(e => !onlyHashes(e)).map(e => byKey.get(keyOf(e.system, e.path))!.game_id as string), ...attachedGameIds])]
  if (updatedGameIds.length > 0) {
    const { data: variants, error: vErr } = await supabase
      .from('game_platforms')
      .select('game_id, esde_playcount, esde_playtime_seconds, esde_last_played, esde_favorite')
      .eq('user_id', userId)
      .in('game_id', updatedGameIds)
    if (vErr) return serverError('rollup_read', vErr)

    // Current statuses, so a game with real hours behind it can stop being a
    // backlog entry — and so nothing else is ever touched.
    const { data: statusRows } = await supabase
      .from('games').select('id, play_status').eq('user_id', userId).in('id', updatedGameIds)
    const statusById = new Map((statusRows ?? []).map((r: AnyRecord) => [String(r.id), String(r.play_status)]))

    const grouped = new Map<string, (VariantPlay & { esde_favorite: boolean | null })[]>()
    for (const v of variants ?? []) {
      const arr = grouped.get(v.game_id) ?? []
      arr.push(v); grouped.set(v.game_id, arr)
    }
    await inChunks([...grouped.entries()], 10, async ([gameId, rows]) => {
      const stats = { ...rollUp(rows), esde_favorite: rollUpEsdeFavorite(rows.map(r => r.esde_favorite)) }
      const promote = shouldAutoMarkPlaying(statusById.get(gameId), stats.esde_playtime_seconds)
      const { error } = await supabase.from('games')
        .update({ ...stats, synced_at: now, ...(promote ? { play_status: 'playing' } : {}) })
        .eq('id', gameId).eq('user_id', userId)
      if (error && !failed.failure) failed.failure = { stage: 'games_rollup', error }
    })
    // Read through a cast: TypeScript still thinks the check above left it null.
    const rollupFailure = failed.failure as { stage: string; error: unknown } | null
    if (rollupFailure) return serverError(rollupFailure.stage, rollupFailure.error)
  }

  return json({
    status: 'ok',
    batch: esdeInt(body.batch),
    received: entries.length,
    // Files not seen before (the device adds created + updated + skipped up to
    // what it sent). `new_games` of them made a game; `attached` became one
    // more variant of a game that was there.
    created: newOnes.length,
    new_games: newGames,
    attached: newOnes.length - newGames,
    updated: updates.length,
    skipped,
    flagged: kept.filter(e => isTrue(e.raw.broken)).length,
    // Entries whose last-played time was more than a day ahead of the server:
    // stored without it.
    ignored_last_played: ignoredLastPlayed,
  })
}

// ─── inventory ───────────────────────────────────────────────────────────────
// What the board already has, so the device sends full fields only for a game
// that is new and play figures only for one that changed. Keys only: no title,
// no picture, nothing of the owner's own edits.
const INVENTORY_PAGE = 500

async function inventory(body: AnyRecord, userId: string): Promise<Response> {
  const page = body.page ?? 0
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0 || page >= 10000) {
    return json({ status: 'validation_error', errors: { page: 'page must be a whole number from 0 to 9999' } }, 400)
  }
  const from = page * INVENTORY_PAGE
  const { data, error } = await supabase.from('game_platforms')
    .select('esde_system, esde_path')
    .eq('user_id', userId).not('esde_path', 'is', null)
    .order('id', { ascending: true }).range(from, from + INVENTORY_PAGE - 1)
  if (error) return serverError('inventory', error)
  const rows = data ?? []
  return json({
    status: 'ok',
    variants: rows.map((r: AnyRecord) => ({ esde_system: r.esde_system, esde_path: r.esde_path })),
    more: rows.length === INVENTORY_PAGE,
    // An entry may carry `rom_hashes` (247): a device never sends them to a board that does not say so.
    rom_hashes: true,
  })
}

// ─── play_queue ──────────────────────────────────────────────────────────────
// The board's Play Queue, read the way the Games page reads it
// (src/features/games/api/gamesApi.ts fetchPlayQueue): queued games, a hidden
// game left out, in play order, then title, then id. `order` is the game's
// place in that queue (1 = next), so the device's list matches the board's
// numbering even where a queued game has no ES-DE variant to send.
async function playQueue(userId: string): Promise<Response> {
  const queued: AnyRecord[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('games')
      .select('id, title, play_order')
      .eq('user_id', userId).not('play_order', 'is', null).neq('play_status', 'hidden')
      .order('play_order', { ascending: true }).order('title', { ascending: true }).order('id', { ascending: true })
      .range(from, from + 999)
    if (error) return serverError('play_queue', error)
    queued.push(...(data ?? []))
    if ((data ?? []).length < 1000 || from >= 20000) break
  }

  // One ES-DE variant per game: the primary one when it has an ES-DE path,
  // else the ES-DE variant with the lowest id.
  const chosen = new Map<string, AnyRecord>()
  const ids = queued.map(g => String(g.id))
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('game_platforms')
      .select('id, game_id, esde_system, esde_path, is_primary_variant')
      .eq('user_id', userId).in('game_id', ids.slice(i, i + 100)).not('esde_path', 'is', null)
    if (error) return serverError('play_queue_variants', error)
    for (const v of data ?? []) {
      if (typeof v.esde_system !== 'string' || !v.esde_system || typeof v.esde_path !== 'string' || !v.esde_path) continue
      const key = String(v.game_id)
      const best = chosen.get(key)
      const better = !best
        || (v.is_primary_variant === true && best.is_primary_variant !== true)
        || (v.is_primary_variant === best.is_primary_variant && String(v.id) < String(best.id))
      if (better) chosen.set(key, v)
    }
  }

  const games: AnyRecord[] = []
  let skipped = 0
  queued.forEach((g, i) => {
    const v = chosen.get(String(g.id))
    if (!v) { skipped++; return }
    games.push({ system: v.esde_system, path: v.esde_path, title: g.title, order: i + 1 })
  })
  return json({ status: 'ok', games, skipped })
}

// ─── report_run ──────────────────────────────────────────────────────────────
// The device's own line for one sync run (migration 240's esde_sync_runs).
// Every field is checked here against an allow-list or a range, and the table's
// CHECKs refuse again whatever slipped through. Runs older than 180 days go
// when a new one is stored.
const RUN_FIELDS = ['started_at', 'finished_at', 'trigger', 'status', 'games_on_card', 'created', 'updated',
  'queue_games', 'failures_since_last_ok', 'error', 'health', 'script_version'] as const
const RUN_COUNTS = ['games_on_card', 'created', 'updated', 'queue_games', 'failures_since_last_ok'] as const
const RUN_MAX_COUNT = 1_000_000
const RUN_KEEP_DAYS = 180
const RUN_KEEP_COUNT = 2000
const RUN_MAX_PER_DAY = 100
const DAY_MS = 86_400_000
const HEALTH_MAX_BYTES = 16384
const HEALTH_MAX_DEPTH = 4
const isPlainObject = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v)
// Code points, as Postgres's char_length counts them.
const charLength = (s: string) => [...s].length
// No control character but tab and newline: a NUL would fail the insert, the rest has no place in a log line.
const CONTROL = { test: (s: string): boolean => [...s].some(ch => { const c = ch.charCodeAt(0); return (c < 32 && c !== 9 && c !== 10) || c === 127 }) }

/** An ISO 8601 instant with its offset ("2026-12-21T22:00:00Z", "…+01:00"), every part in range; else null. */
function isoInstantMs(v: unknown): number | null {
  if (typeof v !== 'string' || v.length > 40) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?(Z|[+-](\d{2}):(\d{2}))$/.exec(v)
  if (!m) return null
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number)
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth || h > 23 || mi > 59 || se > 59) return null
  if (m[8] !== 'Z' && (Number(m[9]) > 14 || Number(m[10]) > 59)) return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? ms : null
}

function jsonDepth(v: unknown): number {
  if (Array.isArray(v)) return 1 + Math.max(0, ...v.map(jsonDepth))
  if (isPlainObject(v)) return 1 + Math.max(0, ...Object.values(v).map(jsonDepth))
  return 0
}

/** A key or a text anywhere inside holds a control character (Postgres refuses a NUL in jsonb). */
function jsonHasControl(v: unknown): boolean {
  if (typeof v === 'string') return CONTROL.test(v)
  if (Array.isArray(v)) return v.some(jsonHasControl)
  if (isPlainObject(v)) return Object.entries(v).some(([k, x]) => CONTROL.test(k) || jsonHasControl(x))
  return false
}

type RunRow = Record<(typeof RUN_FIELDS)[number], unknown>

function validateRun(run: unknown, nowMs: number): { ok: true; row: RunRow } | { ok: false; errors: AnyRecord } {
  if (!isPlainObject(run)) return { ok: false, errors: { run: 'run must be an object' } }
  const errors: AnyRecord = {}
  for (const k of Object.keys(run)) {
    if (!(RUN_FIELDS as readonly string[]).includes(k)) errors[k.slice(0, 40)] = 'unknown field'
  }

  const started = isoInstantMs(run.started_at)
  const finished = isoInstantMs(run.finished_at)
  if (started === null) errors.started_at = 'started_at must be an ISO 8601 time with its offset'
  else if (started < Date.UTC(2020, 0, 1)) errors.started_at = 'started_at is before 2020'
  if (finished === null) errors.finished_at = 'finished_at must be an ISO 8601 time with its offset'
  else if (finished > nowMs + DAY_MS) errors.finished_at = 'finished_at is more than a day ahead of the server'
  if (started !== null && finished !== null) {
    if (finished < started) errors.finished_at = 'finished_at is before started_at'
    else if (finished - started > DAY_MS) errors.finished_at = 'a run lasts at most a day'
  }

  if (run.trigger !== 'sleep' && run.trigger !== 'manual') errors.trigger = 'trigger must be sleep or manual'
  if (run.status !== 'ok' && run.status !== 'failed') errors.status = 'status must be ok or failed'

  for (const k of RUN_COUNTS) {
    const n = run[k] ?? 0
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > RUN_MAX_COUNT) errors[k] = `${k} must be a whole number from 0 to ${RUN_MAX_COUNT}`
  }

  const error = run.error ?? null
  if (error !== null) {
    if (typeof error !== 'string' || !/\S/.test(error) || charLength(error) > 500 || CONTROL.test(error)) {
      errors.error = 'error must be text of 1 to 500 characters (no control characters), or null'
    }
  }

  const health = run.health ?? {}
  if (!isPlainObject(health)) errors.health = 'health must be an object'
  else if (new TextEncoder().encode(JSON.stringify(health)).length > HEALTH_MAX_BYTES) errors.health = `health is over ${HEALTH_MAX_BYTES} bytes`
  else if (jsonDepth(health) > HEALTH_MAX_DEPTH) errors.health = `health is nested deeper than ${HEALTH_MAX_DEPTH} levels`
  else if (jsonHasControl(health)) errors.health = 'health holds a control character'

  if (typeof run.script_version !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/.test(run.script_version)) {
    errors.script_version = 'script_version must be 1 to 32 characters of letters, digits and . _ + -'
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    row: {
      started_at: new Date(started!).toISOString(),
      finished_at: new Date(finished!).toISOString(),
      trigger: run.trigger, status: run.status,
      games_on_card: run.games_on_card ?? 0, created: run.created ?? 0, updated: run.updated ?? 0,
      queue_games: run.queue_games ?? 0, failures_since_last_ok: run.failures_since_last_ok ?? 0,
      error, health, script_version: run.script_version,
    },
  }
}

async function reportRun(body: AnyRecord, userId: string): Promise<Response> {
  const nowMs = Date.now()
  const parsed = validateRun(body.run, nowMs)
  if (!parsed.ok) return json({ status: 'validation_error', errors: parsed.errors }, 400)
  const row = parsed.row

  // A report re-sent after a lost answer is the same run: stored once.
  const { data: same, error: sameErr } = await supabase.from('esde_sync_runs').select('id')
    .eq('user_id', userId).eq('started_at', row.started_at).eq('finished_at', row.finished_at).eq('trigger', row.trigger).limit(1)
  if (sameErr) return serverError('run_lookup', sameErr)
  const duplicate = (same ?? []).length > 0
  if (!duplicate) {
    // At most RUN_MAX_PER_DAY runs in 24 hours, by the server's own clock: a
    // device stuck in a loop (or a stolen secret) cannot fill the table. 409,
    // not 429: retrying would not help, and the device reports it plainly.
    const { count, error: countErr } = await supabase.from('esde_sync_runs').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).gte('created_at', new Date(nowMs - DAY_MS).toISOString())
    if (countErr) return serverError('run_count', countErr)
    if ((count ?? 0) >= RUN_MAX_PER_DAY) return json({ status: 'error', error: 'too_many_runs' }, 409)
    const { error } = await supabase.from('esde_sync_runs').insert({ ...row, user_id: userId })
    // 23514: a table CHECK refused what the checks above let through — the device's fault, not the server's.
    if (error?.code === '23514') return json({ status: 'validation_error', errors: { run: 'refused by the database checks' } }, 400)
    if (error) return serverError('run_insert', error)
  }

  // Keep 180 days and at most RUN_KEEP_COUNT runs. The run is stored either
  // way; a failed prune is tried again with the next report.
  let pruned = true
  const cutoff = new Date(nowMs - RUN_KEEP_DAYS * DAY_MS).toISOString()
  const { error: oldErr } = await supabase.from('esde_sync_runs').delete().eq('user_id', userId).lt('finished_at', cutoff)
  if (oldErr) { pruned = false; console.error(`esde-sync run_prune_age failed: ${String(oldErr.code ?? '')}`) }
  const { data: extra, error: extraErr } = await supabase.from('esde_sync_runs').select('id').eq('user_id', userId)
    .order('finished_at', { ascending: false }).order('id', { ascending: false }).range(RUN_KEEP_COUNT, RUN_KEEP_COUNT + 999)
  if (extraErr) { pruned = false; console.error(`esde-sync run_prune_count failed: ${String(extraErr.code ?? '')}`) }
  const extraIds = (extra ?? []).map((r: AnyRecord) => String(r.id))
  for (let i = 0; i < extraIds.length; i += 100) {
    const { error } = await supabase.from('esde_sync_runs').delete().eq('user_id', userId).in('id', extraIds.slice(i, i + 100))
    if (error) { pruned = false; console.error(`esde-sync run_prune_count failed: ${String(error.code ?? '')}`); break }
  }
  return json({ status: 'ok', duplicate, pruned })
}

const ACTIONS = ['import_esde_games', 'inventory', 'play_queue', 'report_run']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json({ status: 'error', error: 'Method Not Allowed' }, 405)

  const secret = Deno.env.get('ESDE_SYNC_SECRET')
  const given = req.headers.get('x-esde-secret')
  if (!secret || !(await sameSecret(given ?? '', secret))) return json({ status: 'error', error: 'Unauthorized' }, 401)
  const userId = Deno.env.get('HEVY_USER_ID')
  if (!userId) return json({ status: 'error', error: 'Server not configured (HEVY_USER_ID)' }, 503)

  const parsedBody = await req.json().catch(() => null)
  if (!isPlainObject(parsedBody)) return json({ status: 'validation_error', errors: { body: 'the body must be a JSON object' } }, 400)
  const body = parsedBody
  const action = body.action ?? 'import_esde_games'
  if (typeof action !== 'string' || !ACTIONS.includes(action)) {
    return json({ status: 'error', error: `Unknown action (one of ${ACTIONS.join(', ')})` }, 400)
  }

  try {
    if (action === 'inventory') return await inventory(body, userId)
    if (action === 'play_queue') return await playQueue(userId)
    if (action === 'report_run') return await reportRun(body, userId)
    return await importGames(body, userId)
  } catch (e) {
    return serverError('unexpected', e)
  }
})
