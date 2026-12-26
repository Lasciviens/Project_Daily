// media-watch — the daily look at TMDB for every title in the owner's library (media alerts, owner 03.12.2026: "Tv series
// that are completed are just completed but when there is a new season coming I would never know.. The app should find it
// somehow and notify me!").
//
// Caller: only the pg_cron job of migration 218, with `x-cron-secret` == PUSH_CRON_SECRET (constant time, `sameSecret`),
// acting as HEVY_USER_ID with the service role. verify_jwt = false (config.toml). The request body is never read.
//
// One run:
//   1. `media_watch_targets(user)` (218) — every library title, Dropped included, plus the bookmarked films.
//   2. Which titles to read from TMDB:
//      • shows: the ones TMDB lists in /tv/changes since the last run (up to 13 days back), every show with no
//        `media_title_state` row yet (the first snapshot is the baseline — the database makes no notice from it), and
//        every show not read for 7 days (TMDB's change list doesn't flag a new streaming service, and it is the safety
//        net for a change a cut-short run missed). When reading the change list would cost more calls than reading the
//        shows themselves, every show is read instead;
//      • films: every one, every day, the never-read and longest-unread first (a run cut short goes on there tomorrow).
//   3. `/tv/{id}?append_to_response=videos,watch/providers`, `/movie/{id}?append_to_response=release_dates,videos,watch/providers` —
//      only to TMDB's fixed host, the read token in the Authorization header, paths built from checked integers only.
//      A film's `release_dates` gives both its Norwegian cinema date (type 3) and its Norwegian digital date (type 4,
//      242's digital release notice): one call, no extra one.
//   4. Each answer is cut down to the few checked fields of `media_watch_apply`'s items (<media-watch-parse>), and the
//      items go to `media_watch_apply(user, items)` 25 at a time as they are ready — a run stopped by its deadline, its
//      call budget or TMDB keeps every batch already written. A title TMDB answers 404 for goes as `{media_type, tmdb_id,
//      gone: true}`: 218 marks it, and media_watch_targets leaves it out for 30 days.
// Nothing fails silently: TMDB refusing the token (401), or a token missing or of the wrong shape, tells the owner through
// notify_service_problem(user, 'tmdb') (212's sign-in notice, a service code only); a batch the database refuses is logged
// by its error code.
// The database compares, writes the events and their notices (218; 242: a film's digital release in Norway);
// `lascis-notifications-push` (212) delivers the Now ones within 15 minutes, so this function never calls push-send.
// TMDB facts this relies on: docs/integrations/tmdb.md → "Media alerts (media-watch)" and "Digital release notices".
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
  'Access-Control-Allow-Headers': 'authorization, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })

// <media-watch-parse>
// Pure: TMDB's answer → one checked item of media_watch_apply (218, 242). No Deno, no fetch, no clock (`verify-media-watch`
// runs this text against TMDB's own example shapes). A field TMDB did not answer is null — the database never counts a
// null as a change; an empty list means TMDB answered and there is nothing.
type AnyRec = Record<string, unknown>
interface WatchItem {
  media_type: 'movie' | 'tv'
  tmdb_id: number
  tv_status: string | null
  season_count: number | null
  next_season: number | null
  next_episode: number | null
  next_air_date: string | null
  no_cinema_date: string | null
  no_digital_date: string | null
  trailer_keys: string[] | null
  providers: string[] | null
}
/** TMDB answered "not found" (404): 218 marks the title and media_watch_targets leaves it out for 30 days. */
interface GoneItem { media_type: 'movie' | 'tv'; tmdb_id: number; gone: true }
type ApplyItem = WatchItem | GoneItem

const rec = (v: unknown): AnyRec | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as AnyRec : null)
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null)

/** A TMDB id: a whole number from 1 to 2^31 − 1, as a number or its plain digits. Anything else is null. */
function tmdbIdOf(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^[0-9]{1,10}$/.test(v) ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null
}

/** A whole number in [lo, hi], else null. */
function intIn(v: unknown, lo: number, hi: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null
}

/** A real calendar day 'YYYY-MM-DD' from 1900 to 2100 (TMDB's dates, or the day part of its 'YYYY-MM-DDT…Z'). */
function dayOf(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T[0-9:.]+Z)?$/.exec(v.trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1) return null
  if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null
  return `${m[1]}-${m[2]}-${m[3]}`
}

const TV_STATUSES = ['Returning Series', 'Planned', 'In Production', 'Ended', 'Canceled', 'Pilot']
const VIDEO_KEY = /^[A-Za-z0-9_-]{6,20}$/
const MAX_TRAILERS = 30
const MAX_PROVIDERS = 20
// media_watch_apply's ranges (218; it refuses a whole batch over one value outside them).
const MAX_SEASON = 500
const MAX_EPISODE = 10000

/** Official YouTube trailers and teasers only, newest first, keys of YouTube's own shape. Null when `videos` is missing. */
function trailerKeysOf(videos: unknown): string[] | null {
  const results = list(rec(videos)?.results)
  if (!results) return null
  const picked = results.map(rec).filter((v): v is AnyRec => !!v
    && v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser') && v.official === true
    && typeof v.key === 'string' && VIDEO_KEY.test(v.key))
  const when = (v: AnyRec) => (typeof v.published_at === 'string' && dayOf(v.published_at) ? v.published_at : '')
  picked.sort((a, b) => when(b).localeCompare(when(a)))
  return [...new Set(picked.map(v => v.key as string))].slice(0, MAX_TRAILERS)
}

/** A provider's name as plain text, at most 40 characters: Latin-1 letters (so æ, ø and å stay), digits, spaces and
 *  + & . ' : ! ( ) - inside; it starts with a letter or digit and ends with one or + ! ) — 218's pattern for a service. */
function providerNameOf(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const plain = v.normalize('NFC').replace(/[‘’]/g, "'")
    .replace(/[^0-9A-Za-zÀ-ÖØ-öø-ÿ +&.':!()-]/g, ' ').replace(/\s+/g, ' ')
  const cut = plain.slice(0, 40)
    .replace(/^[^0-9A-Za-zÀ-ÖØ-öø-ÿ]+/, '')
    .replace(/[^0-9A-Za-zÀ-ÖØ-öø-ÿ+!)]+$/, '')
  return cut || null
}

/** The subscription services (`flatrate`) that stream the title in Norway, in TMDB's display order. Null when TMDB did
 *  not answer `watch/providers`; [] when it answered and Norway has none. */
function norwayProvidersOf(watchProviders: unknown): string[] | null {
  const results = rec(rec(watchProviders)?.results)
  if (!results) return null
  const flatrate = list(rec(results.NO)?.flatrate) ?? []
  const rows = flatrate.map(rec).filter((p): p is AnyRec => !!p)
  const prio = (p: AnyRec) => (typeof p.display_priority === 'number' ? p.display_priority : 1e9)
  rows.sort((a, b) => prio(a) - prio(b))
  const names = rows.map(p => providerNameOf(p.provider_name)).filter((n): n is string => !!n)
  return [...new Set(names)].slice(0, MAX_PROVIDERS)
}

/** TMDB's release types (its reference's table): 1 Premiere, 2 Theatrical (limited), 3 Theatrical, 4 Digital, 5 Physical, 6 TV. */
const RELEASE_THEATRICAL = 3
const RELEASE_DIGITAL = 4

/** The earliest day of one release type in TMDB's 'NO' entry (a country can list several of a type: a re-release, a
 *  second service). Null when `release_dates` was not answered, Norway has no entry or none of that type has a real day. */
function norwayReleaseDayOf(releaseDates: unknown, type: number): string | null {
  const countries = list(rec(releaseDates)?.results)
  if (!countries) return null
  const no = countries.map(rec).find(c => c?.iso_3166_1 === 'NO')
  const days = (list(no?.release_dates) ?? []).map(rec)
    .filter((r): r is AnyRec => !!r && r.type === type).map(r => dayOf(r.release_date)).filter((d): d is string => !!d)
  return days.length ? days.sort()[0] : null
}

/** The Norwegian cinema day: the earliest type 3 (Theatrical) release in TMDB's 'NO' entry. Null when none is listed. */
const norwayCinemaDayOf = (releaseDates: unknown): string | null => norwayReleaseDayOf(releaseDates, RELEASE_THEATRICAL)

/** The Norwegian digital day (242): the earliest type 4 (Digital) release in TMDB's 'NO' entry. Null when none is listed. */
const norwayDigitalDayOf = (releaseDates: unknown): string | null => norwayReleaseDayOf(releaseDates, RELEASE_DIGITAL)

/** A show's answer (`/tv/{id}?append_to_response=videos,watch/providers`) → its item. */
function tvItemOf(tmdbId: number, body: unknown): WatchItem {
  const b = rec(body) ?? {}
  const seasons = list(b.seasons)
  const numbered = seasons ? seasons.map(s => intIn(rec(s)?.season_number, 1, MAX_SEASON)).filter((n): n is number => n !== null) : []
  // The highest numbered season TMDB lists (an announced season is listed before it airs); specials (0) never count.
  const seasonCount = seasons ? (numbered.length ? Math.max(...numbered) : 0) : intIn(b.number_of_seasons, 0, MAX_SEASON)
  const next = rec(b.next_episode_to_air)
  const nextSeason = next ? intIn(next.season_number, 0, MAX_SEASON) : null
  const nextEpisode = next ? intIn(next.episode_number, 0, MAX_EPISODE) : null
  return {
    media_type: 'tv', tmdb_id: tmdbId,
    tv_status: typeof b.status === 'string' && TV_STATUSES.includes(b.status) ? b.status : null,
    season_count: seasonCount,
    next_season: nextSeason !== null && nextEpisode !== null ? nextSeason : null,
    next_episode: nextSeason !== null && nextEpisode !== null ? nextEpisode : null,
    next_air_date: next ? dayOf(next.air_date) : null,
    no_cinema_date: null,
    no_digital_date: null,
    trailer_keys: trailerKeysOf(b.videos),
    providers: norwayProvidersOf(b['watch/providers']),
  }
}

/** A film's answer (`/movie/{id}?append_to_response=release_dates,videos,watch/providers`) → its item. */
function movieItemOf(tmdbId: number, body: unknown): WatchItem {
  const b = rec(body) ?? {}
  return {
    media_type: 'movie', tmdb_id: tmdbId,
    tv_status: null, season_count: null, next_season: null, next_episode: null, next_air_date: null,
    no_cinema_date: norwayCinemaDayOf(b.release_dates),
    no_digital_date: norwayDigitalDayOf(b.release_dates),
    trailer_keys: trailerKeysOf(b.videos),
    providers: norwayProvidersOf(b['watch/providers']),
  }
}

/** The /tv/changes ids (positive integers only). */
function changedIdsOf(page: unknown): number[] {
  return (list(rec(page)?.results) ?? []).map(r => tmdbIdOf(rec(r)?.id)).filter((n): n is number => n !== null)
}

const DAY_MS = 864e5
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
/** TMDB keeps a change list for 14 days; 13 keeps the window inside it whatever the hour. */
const CHANGES_DAYS = 13

/** The /tv/changes window: from the day before the newest show snapshot (or 13 days back, whichever is later) to today.
 *  Null when no show was ever read (every show is a baseline). */
function changesWindowOf(lastShowCheck: string | null, nowMs: number): { start_date: string; end_date: string } | null {
  if (!lastShowCheck) return null
  const last = Date.parse(lastShowCheck)
  if (!Number.isFinite(last)) return null
  const start = Math.max(Math.min(last, nowMs) - DAY_MS, nowMs - CHANGES_DAYS * DAY_MS)
  return { start_date: isoDay(start), end_date: isoDay(nowMs) }
}

/** How long a 429 asks us to wait: Retry-After in seconds or as an HTTP date; 2 s when absent or unreadable. */
function retryAfterMsOf(header: string | null, nowMs: number): number {
  const h = (header ?? '').trim()
  if (/^[0-9]{1,6}$/.test(h)) return Number(h) * 1000
  const at = h ? Date.parse(h) : NaN
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : 2000
}
// </media-watch-parse>

// ── TMDB: one fixed host, the token in a header, a deadline, a call budget ─────────────────────────────────────────────
const TMDB_ORIGIN = 'https://api.themoviedb.org'
// TMDB's v4 read token (a JWT: three dot-separated parts). Anything else reads as "not set": nothing is sent.
const TMDB_TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const TMDB_TOKEN = () => { const t = (Deno.env.get('TMDB_READ_TOKEN') ?? '').trim(); return TMDB_TOKEN_SHAPE.test(t) ? t : '' }
const TMDB_TOKEN_MISSING = 'TMDB_READ_TOKEN is not set on the media-watch function, or is not a TMDB "API Read Access Token": set it in Supabase → Edge Functions → Secrets'
// Edge functions stop at 150 s of wall time; the run stops starting calls well before.
const RUN_MS = 100_000
const CALL_BUDGET = 1200
const CALL_TIMEOUT_MS = 10_000
const MAX_RETRY_WAIT_MS = 30_000
const PARALLEL = 4
const BATCH = 25
// A show is read at least once a week: /tv/changes doesn't flag a new streaming service (and a cut-short run can miss a change).
const SHOW_REFRESH_MS = 7 * DAY_MS

type StopReason = 'deadline' | 'budget' | 'rate_limited' | 'token_refused' | 'apply_failed'
/** Ends the run: nothing more is read; every batch already written stays. */
class Stop extends Error {
  constructor(readonly reason: StopReason) { super(reason) }
}
/** One title (or one change page) failed; the run goes on. Its message is ours: a status and a path, never a URL or a key. */
class TmdbError extends Error {}

interface Run { deadline: number; calls: number; stop: StopReason | null }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const PATH = /^\/(?:tv|movie)\/[1-9][0-9]{0,9}$|^\/tv\/changes$/

async function tmdbGet(run: Run, path: string, params: Record<string, string>): Promise<AnyRec | null> {
  if (!PATH.test(path)) throw new TmdbError('refused a TMDB path it did not build')
  const url = new URL(`/3${path}`, TMDB_ORIGIN)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  // The last guard: the exact host and path we built (never startsWith on a URL).
  if (url.origin !== TMDB_ORIGIN || url.pathname !== `/3${path}`) throw new TmdbError('refused a TMDB address it did not build')
  let rateLimited = 0
  let serverErrors = 0
  for (;;) {
    if (run.stop) throw new Stop(run.stop)
    if (Date.now() > run.deadline) throw new Stop('deadline')
    if (run.calls >= CALL_BUDGET) throw new Stop('budget')
    run.calls++
    let res: Response
    try {
      res = await fetch(url.href, {
        headers: { authorization: `Bearer ${TMDB_TOKEN()}`, accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1000, Math.min(CALL_TIMEOUT_MS, run.deadline - Date.now()))),
      })
    } catch {
      // Deno's network error quotes the URL; we name the service only.
      if (serverErrors++ === 0) { await sleep(1000); continue }
      throw new TmdbError(`TMDB could not be reached: ${path}`)
    }
    if (res.status === 401) { await res.body?.cancel(); throw new Stop('token_refused') }
    if (res.status === 404) { await res.body?.cancel(); return null }
    if (res.status === 429) {
      await res.body?.cancel()
      const wait = Math.min(retryAfterMsOf(res.headers.get('retry-after'), Date.now()), MAX_RETRY_WAIT_MS)
      if (rateLimited++ >= 2 || Date.now() + wait > run.deadline) throw new Stop('rate_limited')
      await sleep(wait)
      continue
    }
    if (res.status >= 500) {
      await res.body?.cancel()
      if (serverErrors++ === 0) { await sleep(1000); continue }
      throw new TmdbError(`TMDB ${res.status}: ${path}`)
    }
    if (!res.ok) { await res.body?.cancel(); throw new TmdbError(`TMDB ${res.status}: ${path}`) }
    try { return rec(await res.json()) ?? {} } catch { throw new TmdbError(`TMDB answered something that is not JSON: ${path}`) }
  }
}

// ── The run ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// deno-lint-ignore no-explicit-any
type Db = any // eslint-disable-line @typescript-eslint/no-explicit-any -- supabase-js's builders, used loosely as in trakt-api

interface Target { media_type: 'movie' | 'tv'; tmdb_id: number }

/** Every row of a select or a set-returning rpc, past PostgREST's 1,000-row page. */
async function allRows(build: () => Db): Promise<AnyRec[]> {
  const out: AnyRec[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw new Error(`database read failed (${(error as AnyRec).code ?? 'error'})`)
    out.push(...((data ?? []) as AnyRec[]))
    if (!data || data.length < 1000) return out
  }
}

/** The targets the database gave, kept only when their type and id are well formed, each once. */
function targetsOf(rows: AnyRec[]): Target[] {
  const seen = new Map<string, Target>()
  for (const r of rows) {
    const id = tmdbIdOf(r.tmdb_id)
    if (id === null || (r.media_type !== 'movie' && r.media_type !== 'tv')) continue
    seen.set(`${r.media_type}:${id}`, { media_type: r.media_type, tmdb_id: id })
  }
  return [...seen.values()]
}

async function watch(db: Db, userId: string) {
  const run: Run = { deadline: Date.now() + RUN_MS, calls: 0, stop: null }
  const errors: string[] = []
  const note = (msg: string) => { if (errors.length < 10) errors.push(msg) }
  const out = { targets: { tv: 0, movie: 0 }, changesRead: 0, mode: 'changes' as 'changes' | 'full' | 'baseline', checked: 0, gone: 0, failed: 0, titles: 0, events: 0 }

  const targets = targetsOf(await allRows(() => db.rpc('media_watch_targets', { p_user: userId })))
  const state = await allRows(() => db.from('media_title_state').select('media_type, tmdb_id, checked_at').eq('user_id', userId))
  const checkedAt = new Map<string, number>()
  for (const s of state) {
    const id = tmdbIdOf(s.tmdb_id)
    const at = typeof s.checked_at === 'string' ? Date.parse(s.checked_at) : NaN
    if (id !== null && Number.isFinite(at)) checkedAt.set(`${s.media_type}:${id}`, at)
  }
  const key = (t: Target) => `${t.media_type}:${t.tmdb_id}`
  const shows = targets.filter(t => t.media_type === 'tv')
  const films = targets.filter(t => t.media_type === 'movie')
  out.targets = { tv: shows.length, movie: films.length }

  // Shows: never read, not read for 7 days, or changed on TMDB since the last run (the longest-unread first, below).
  const now = Date.now()
  const showDue = new Set(shows.filter(t => { const at = checkedAt.get(key(t)); return at === undefined || now - at > SHOW_REFRESH_MS }).map(key))
  const lastShowCheck = Math.max(-Infinity, ...shows.map(t => checkedAt.get(key(t)) ?? -Infinity))
  const window = changesWindowOf(Number.isFinite(lastShowCheck) ? new Date(lastShowCheck).toISOString() : null, now)
  const quiet = shows.filter(t => !showDue.has(key(t)))
  let readAllShows = false
  if (!window || !quiet.length) out.mode = 'baseline'
  else {
    try {
      const library = new Set(quiet.map(t => t.tmdb_id))
      const first = await tmdbGet(run, '/tv/changes', { ...window, page: '1' })
      out.changesRead++
      const pages = intIn(first?.total_pages, 0, 500)
      // A page count we can't read (missing, or past TMDB's 500): the list can't be trusted, so every quiet show is read.
      // Reading the rest of the list would cost more calls than reading the quiet shows themselves: the same.
      if (pages === null || pages - 1 >= quiet.length) readAllShows = true
      else {
        const changed = new Set(changedIdsOf(first))
        for (let p = 2; p <= pages; p++) {
          for (const id of changedIdsOf(await tmdbGet(run, '/tv/changes', { ...window, page: String(p) }))) changed.add(id)
          out.changesRead++
        }
        for (const id of changed) if (library.has(id)) showDue.add(`tv:${id}`)
      }
    } catch (e) {
      // Out of time, calls or TMDB's patience: the run ends here (the next run's window still covers these days).
      if (e instanceof Stop) run.stop = e.reason
      else {
        // A page TMDB failed to give: every quiet show is read instead, so no change is missed.
        note(e instanceof TmdbError ? e.message : 'the TMDB change list could not be read')
        readAllShows = true
      }
    }
    if (readAllShows) { out.mode = 'full'; for (const t of quiet) showDue.add(key(t)) }
  }
  const age = (t: Target) => checkedAt.get(key(t)) ?? -Infinity
  const queue: Target[] = [
    ...shows.filter(t => showDue.has(key(t))).sort((a, b) => age(a) - age(b)),
    ...[...films].sort((a, b) => age(a) - age(b)),
  ]

  // Writes go 25 at a time, one after another, as items are ready.
  let pending: ApplyItem[] = []
  let writing: Promise<void> = Promise.resolve()
  const flush = () => {
    if (!pending.length) return writing
    const items = pending
    pending = []
    writing = writing.then(async () => {
      if (run.stop === 'apply_failed') return
      const apply = async (batch: ApplyItem[]) => {
        const { data, error } = await db.rpc('media_watch_apply', { p_user: userId, p_items: batch })
        if (error) return String((error as AnyRec).code ?? 'error')
        const d = rec(data) ?? {}
        out.titles += intIn(d.titles, 0, 1e6) ?? 0
        out.events += intIn(d.events, 0, 1e6) ?? 0
        return null
      }
      const code = await apply(items)
      if (code === null) return
      // 22023: the database refused a value. One title must not hold back the rest (it would be first in line every
      // day): each goes alone, and only the refused ones are left out.
      if (code === '22023') {
        for (const item of items) {
          const one = await apply([item])
          if (one === null) continue
          if ('gone' in item) out.gone--
          else out.checked--
          out.failed++
          note(`media_watch_apply refused ${item.media_type} ${item.tmdb_id} (${one})`)
          if (one !== '22023') { run.stop = 'apply_failed'; return }
        }
        return
      }
      run.stop = 'apply_failed'
      note(`media_watch_apply failed (${code})`)
    })
    return writing
  }

  let next = 0
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (!run.stop && next < queue.length) {
      const t = queue[next++]
      try {
        const body = t.media_type === 'tv'
          ? await tmdbGet(run, `/tv/${t.tmdb_id}`, { append_to_response: 'videos,watch/providers', language: 'en-US' })
          : await tmdbGet(run, `/movie/${t.tmdb_id}`, { append_to_response: 'release_dates,videos,watch/providers', language: 'en-US' })
        if (body === null) {
          pending.push({ media_type: t.media_type, tmdb_id: t.tmdb_id, gone: true })
          out.gone++
        } else {
          pending.push(t.media_type === 'tv' ? tvItemOf(t.tmdb_id, body) : movieItemOf(t.tmdb_id, body))
          out.checked++
        }
        if (pending.length >= BATCH) await flush()
      } catch (e) {
        if (e instanceof Stop) { run.stop ??= e.reason; break }
        out.failed++
        note(e instanceof TmdbError ? e.message : 'unexpected error')
      }
    }
  }))
  await flush()
  return { ...out, calls: run.calls, stopped: run.stop, left: Math.max(0, queue.length - out.checked - out.gone - out.failed), errors }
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

// TMDB refused the token, or it is missing or misshaped: the owner hears of it (212's sign-in notice for the service 'tmdb';
// the database builds it from the code alone and writes at most one a day while an unread one is there). Best effort: a
// failure here never changes the answer.
async function notifySignInFailed(db: Db, userId: string): Promise<void> {
  try {
    const { error } = await db.rpc('notify_service_problem', { p_user: userId, p_service: 'tmdb' })
    if (error) console.error(`media-watch: the TMDB notice was not written (${(error as AnyRec).code ?? 'error'})`)
  } catch {
    console.error('media-watch: the TMDB notice was not written')
  }
}

const TOKEN_REFUSED = 'TMDB rejected TMDB_READ_TOKEN on the media-watch function (401)'

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method Not Allowed' }, 405)

  // ── Auth: the cron secret only; the account is the owner's, never one from the request ──
  const cronSecret = Deno.env.get('PUSH_CRON_SECRET')
  const given = req.headers.get('x-cron-secret')
  const viaCron = !!cronSecret && await sameSecret(given ?? '', cronSecret)
  if (!viaCron) return json({ ok: false, error: 'Unauthorized' }, 401)
  const userId = Deno.env.get('HEVY_USER_ID')
  if (!userId) return json({ ok: false, error: 'HEVY_USER_ID is not set' }, 500)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  if (!TMDB_TOKEN()) {
    await notifySignInFailed(db, userId)
    return json({ ok: false, error: TMDB_TOKEN_MISSING }, 503)
  }

  try {
    const result = await watch(db, userId)
    if (result.stopped === 'token_refused') {
      await notifySignInFailed(db, userId)
      return json({ ok: false, error: TOKEN_REFUSED, ...result }, 502)
    }
    // The errors list holds only our own wording (the database's error code, never its message).
    if (result.stopped === 'apply_failed') console.error(`media-watch: media_watch_apply stopped the run — ${result.errors.filter(m => m.startsWith('media_watch_apply')).join('; ')}`)
    return json({ ok: result.stopped !== 'apply_failed', ...result })
  } catch (e) {
    if (e instanceof Stop && e.reason === 'token_refused') {
      await notifySignInFailed(db, userId)
      return json({ ok: false, error: TOKEN_REFUSED }, 502)
    }
    // Only our own messages leave the function (a status and a path, or a database error code).
    const msg = e instanceof TmdbError || (e instanceof Error && /^database read failed \([A-Za-z0-9_]{1,20}\)$/.test(e.message)) ? e.message : 'unexpected error'
    console.error(`media-watch: ${msg}`)
    return json({ ok: false, error: msg }, 500)
  }
})
