// steam-api — proxies the Steam Web API so the personal API key stays
// server-side (STEAM_API_KEY + STEAM_ID64 in Vault, never in the client).
// Single-user app (same pattern as HEVY_USER_ID) — no per-caller scoping
// needed for the Steam calls themselves. `verify_jwt` stays ON, and the
// caller must also be the owner (isAppUser) — the platform check alone admits
// any project JWT.
//
// api.steampowered.com sends no CORS headers — confirmed via community
// reports (github.com/xDimGG/node-steamapi#27) — so this proxy is mandatory,
// not a convenience. Endpoint shapes below are Valve's own documented Web
// API (partner.steamgames.com/doc/webapi_overview), except the two
// `store.steampowered.com` ones (app_details, app_reviews) which are
// community-documented and undocumented by Valve — flagged at their call
// sites.
//
// If STEAM_API_KEY/STEAM_ID64 aren't set yet, every action returns
// { error: 'not_configured' } rather than throwing — safe to deploy before
// the secrets exist, same convention as food-search's missing-key fallback.
//
// STORE METADATA IS CACHED IN THE DB (migration 092's `steam_apps`), unlike
// every other call here which is a pure passthrough. The reason is a hard
// constraint, not a preference: `appdetails` is rate-limited to roughly 200
// requests / 5 minutes per IP and returns ~36 KB per app, so a 400-game
// library cannot be enriched live on every page load. The service-role
// client below exists ONLY for that cache — no user data is ever written.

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

// <service-call>
// GENERATED from src/shared/net/serviceCall.ts by scripts/sync-service-call.mjs.
// Do not edit here — edit the source and re-run the script.
/* eslint-disable @typescript-eslint/no-unused-vars -- a function uses only part of this module (linted in src/) */

// One call to an outside service from an edge function, with a limit (24.12.2026). The one source: this file is copied
// into each function between the `// <service-call>` markers by scripts/sync-service-call.mjs (a function carries no
// shared import), so edit it here. The browser has its own, much smaller one: fetchWithin.ts.
//
// - The limit covers the whole answer, its body too, and a second try: a service that takes the call and then says
//   nothing can't hold the function until the platform stops it at 150 s.
// - Only a call that may be repeated is tried again, once, after a short pause (`again`).
// - An error names the service in plain words, never an address, a key or the service's own text.

/** Why a call failed, for the code that must tell "sign in again" from "it is down". */
type ServiceFailureKind =
  | 'busy'          // 429: too many requests
  | 'down'          // 5xx
  | 'slow'          // no whole answer inside the limit
  | 'unreachable'   // the network failed
  | 'refused'       // 401 / 403
  | 'rejected'      // another status that is not a success
  | 'unreadable'    // an answer this app can't read

class ServiceError extends Error {
  readonly service: string
  readonly kind: ServiceFailureKind
  /** The HTTP status, 0 when there was no answer. */
  readonly status: number
  /** The service may have done what was asked, although no good answer came. A write is then never sent again blindly. */
  readonly maybeDone: boolean
  constructor(service: string, kind: ServiceFailureKind, message: string, status = 0, maybeDone = false) {
    super(message)
    this.name = 'ServiceError'
    this.service = service
    this.kind = kind
    this.status = status
    this.maybeDone = maybeDone
  }
}

/** Down, busy, slow or unreadable: it passes by itself, and says nothing about the sign-in. */
const isPassing = (e: unknown): boolean => e instanceof ServiceError && e.kind !== 'refused' && e.kind !== 'rejected'

interface ServiceCall {
  /** The name a person reads in an error. */
  service: string
  /** The whole call ends within this, its second try and the pause before it included. */
  limitMs: number
  /** When the run making the call must have ended (ms since 1970): no call lasts past it, and none starts after it. */
  until?: number
  /**
   * What may be tried once more: 'read' — a network failure, a 5xx or a 429; 'busy' — only a 429 (the service did
   * nothing); 'never'. A GET is a 'read', anything else 'never', unless said here.
   */
  again?: 'read' | 'busy' | 'never'
  /** What a 401 or 403 means here: 'sign-in' (the default) or 'API key'. */
  proof?: string
  /** The largest answer read (20 MB). */
  maxBytes?: number
  /** Asked before the body is read: false leaves it unread (a redirect, a file of another type). */
  wantsBody?: (status: number, headers: Headers) => boolean
  /** The fetch to use when it is not the global one. */
  fetch?: typeof fetch
}

interface ServiceAnswer {
  service: string
  status: number
  ok: boolean
  headers: Headers
  bytes: ArrayBuffer
  text: () => string
  /** The body as JSON; an HTML page, an empty or a half body is a failure in plain words. */
  json: () => unknown
}

const SERVICE_PAUSE_MS = 1_500
/** A service that asks for a longer wait than this is not waited for: the caller hears how long it is. */
const SERVICE_WAIT_MAX_MS = 10_000
const SERVICE_MAX_BYTES = 20 * 1024 * 1024

const unreadableAnswer = (service: string, status = 200, maybeDone = true) =>
  new ServiceError(service, 'unreadable', `${service} sent an answer this app could not read — try again in a few minutes`, status, maybeDone)

/** `Retry-After` in ms: a number of seconds or an HTTP date; null when it is absent or neither. */
function retryAfterMs(headers: Headers, now = Date.now()): number | null {
  const raw = headers.get('retry-after')?.trim()
  if (!raw) return null
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - now
  return Number.isFinite(ms) ? Math.max(0, ms) : null
}

function inWords(ms: number | null): string {
  if (ms === null) return 'in a few minutes'
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  if (minutes > 120) return `in ${Math.ceil(minutes / 60)} hours`
  return `in ${minutes} minute${minutes === 1 ? '' : 's'}`
}

/** A status that is not a success, in plain words. */
function serviceFailure(answer: Pick<ServiceAnswer, 'service' | 'status' | 'headers'>, proof = 'sign-in'): ServiceError {
  const { service, status, headers } = answer
  if (status === 429) return new ServiceError(service, 'busy', `${service} is busy (too many requests) — try again ${inWords(retryAfterMs(headers))}`, status)
  if (status >= 500) return new ServiceError(service, 'down', `${service} has a problem on its side (HTTP ${status}) — try again in a few minutes`, status, true)
  if (status === 401 || status === 403) return new ServiceError(service, 'refused', `${service} refused the ${proof} (HTTP ${status})`, status)
  return new ServiceError(service, 'rejected', `${service} did not accept the request (HTTP ${status})`, status)
}

async function readWithin(res: Response, call: ServiceCall): Promise<ArrayBuffer> {
  const max = call.maxBytes ?? SERVICE_MAX_BYTES
  const tooLarge = () => new ServiceError(call.service, 'unreadable', `${call.service} sent more than this app reads`, res.status, true)
  if (!res.body) return new ArrayBuffer(0)
  if (call.wantsBody && !call.wantsBody(res.status, res.headers)) { await res.body.cancel(); return new ArrayBuffer(0) }
  if (Number(res.headers.get('content-length')) > max) { await res.body.cancel(); throw tooLarge() }
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) { await reader.cancel(); throw tooLarge() }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out.buffer
}

async function askOnce(url: string, init: RequestInit, call: ServiceCall, end: number): Promise<ServiceAnswer> {
  const { service } = call
  const left = end - Date.now()
  if (left <= 0) throw new ServiceError(service, 'slow', `There was no time left to ask ${service} — try again in a few minutes`)
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ServiceError(service, 'slow', `${service} took too long to answer — try again in a few minutes`, 0, true))
      abort.abort()
    }, left)
  })
  const ask = async (): Promise<ServiceAnswer> => {
    const res = await (call.fetch ?? fetch)(url, { ...init, signal: abort.signal })
    const bytes = await readWithin(res, call)
    const text = () => new TextDecoder().decode(bytes)
    const json = () => { try { return JSON.parse(text()) as unknown } catch { throw unreadableAnswer(service, res.status) } }
    return { service, status: res.status, ok: res.ok, headers: res.headers, bytes, text, json }
  }
  try {
    return await Promise.race([ask(), late])
  } catch (e) {
    if (e instanceof ServiceError) throw e
    // The network's own error quotes the address, and some addresses hold a key: only the service is named.
    throw new ServiceError(service, 'unreachable', `${service} could not be reached — try again in a few minutes`, 0, true)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * One call. Answers whatever status the service gave; throws a ServiceError only when there is no whole answer. The
 * second try, when there is one, starts inside the same limit.
 */
async function callService(url: string, init: RequestInit, call: ServiceCall): Promise<ServiceAnswer> {
  const end = Math.min(Date.now() + call.limitMs, call.until ?? Infinity)
  const again = call.again ?? ((init.method ?? 'GET').toUpperCase() === 'GET' ? 'read' : 'never')
  for (let last = again === 'never'; ; last = true) {
    let answer: ServiceAnswer | null = null
    let failure: unknown = null
    try { answer = await askOnce(url, init, call, end) } catch (e) { failure = e }
    const status = answer?.status ?? 0
    const mayRepeat = answer
      ? status === 429 || (status >= 500 && again === 'read')
      : again === 'read' && failure instanceof ServiceError && failure.kind === 'unreachable'
    const wait = (status === 429 && answer ? retryAfterMs(answer.headers) : null) ?? SERVICE_PAUSE_MS
    // At least a second must be left for the second try.
    if (last || !mayRepeat || wait > SERVICE_WAIT_MAX_MS || Date.now() + wait + 1_000 > end) {
      if (answer) return answer
      throw failure
    }
    await new Promise(resolve => { setTimeout(resolve, wait) })
  }
}

/** One call whose success is a JSON body: any other status, and a body that isn't JSON, throws a ServiceError. */
async function callForJson(url: string, init: RequestInit, call: ServiceCall): Promise<unknown> {
  const answer = await callService(url, init, call)
  if (!answer.ok) throw serviceFailure(answer, call.proof)
  return answer.json()
}

/**
 * A database write that must land, tried four times over about 3 s: a renewed sign-in whose old refresh token is dead
 * already can't be asked for twice, so the save is repeated, never the renewal. Answers the last error, or null.
 */
async function saveFirmly(write: () => PromiseLike<{ error: unknown }>): Promise<unknown> {
  let problem: unknown = null
  for (const wait of [0, 300, 900, 2_000]) {
    if (wait) await new Promise(resolve => { setTimeout(resolve, wait) })
    try { problem = (await write()).error ?? null } catch (e) { problem = e ?? new Error('no answer') }
    if (problem === null) return null
  }
  return problem
}

/** Refresh tokens this running copy of the function already looked for in full: their refusal is real. */
const refusedForGood = new Set<string>()

/**
 * After a refused renewal: two requests can renew one sign-in at the same moment, and the service then takes the first
 * and refuses the second, whose refresh token died with the first. Reads the stored sign-in until it is no longer the
 * `refused` one, for about 33 s: the other request's renewal may take its whole 30 s and must still be saved. null when
 * nobody renewed it, so the refusal is real — and the next request on this copy, refused with the same token, looks once.
 */
async function renewedMeanwhile<T>(refused: string, read: () => Promise<T | null>, isRenewed: (stored: T) => boolean): Promise<T | null> {
  for (const wait of refusedForGood.has(refused) ? [0] : [0, 1_500, 1_500, 3_000, 6_000, 10_000, 11_000]) {
    if (wait) await new Promise(resolve => { setTimeout(resolve, wait) })
    const stored = await read()
    if (stored !== null && isRenewed(stored)) return stored
  }
  refusedForGood.add(refused)
  return null
}

/* eslint-enable @typescript-eslint/no-unused-vars */
// </service-call>

// Owner lock (security audit 10.10.2026, migration 139): this function serves
// only the owner (HEVY_USER_ID) and accounts listed in app_allowed_users (for
// example a test account). The owner never needs the table, so the check also
// works before migration 139 is applied.
async function isAppUser(userId: string): Promise<boolean> {
  if (userId === Deno.env.get('HEVY_USER_ID')) return true
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data, error } = await admin.from('app_allowed_users').select('user_id').eq('user_id', userId).maybeSingle()
  return !error && !!data
}

const STEAM = 'https://api.steampowered.com'
const STORE = 'https://store.steampowered.com'

// A store page changes rarely; a review score moves daily. Two TTLs.
const DETAILS_TTL_MS = 14 * 24 * 60 * 60 * 1000
const REVIEWS_TTL_MS = 24 * 60 * 60 * 1000
// Rate-limit budget guard: never fetch more than this many uncached apps in
// one request, however many the client asked for. The response reports what
// is still missing so the client can come back for the rest.
const MAX_STORE_FETCHES_PER_CALL = 20

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

type Action =
  | 'profile' | 'owned_games' | 'achievements' | 'level_badges'
  | 'app_details' | 'app_reviews' | 'current_players'

type AnyRec = Record<string, unknown>

// How long one Steam call gets, a second try included (every call here only reads).
const STEAM_CALL_MS = 15_000
// The platform stops a run at 150 s; the store calls go one after another and stop asking before that.
const RUN_MS = 100_000

type Json = any // eslint-disable-line @typescript-eslint/no-explicit-any -- loose outside JSON, read field by field all through this function

/** One Steam read. An answer that is not an object (an error page, `null`) is a failure, never "nothing there". */
async function steamRead(url: string, init: RequestInit = {}, until?: number): Promise<Json> {
  const body = await callForJson(url, init, { service: 'Steam', limitMs: STEAM_CALL_MS, until, proof: 'API key' })
  if (!body || typeof body !== 'object') throw unreadableAnswer('Steam')
  return body
}

// The key travels in Valve's `x-webapi-key` header, never in the URL —
// partner.steamgames.com/doc/webapi_overview/auth (checked 26.10.2026): "In
// cases where an API key is required, it can be provided either as a standard
// parameter or by setting the 'x-webapi-key' request header value."
function steamGet(path: string, params: Record<string, string>, key?: string): Promise<Json> {
  return steamRead(`${STEAM}${path}?${new URLSearchParams(params).toString()}`, key ? { headers: { 'x-webapi-key': key }, redirect: 'error' } : {})
}

function db() {
  return createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
}

// ─── Store metadata (cached) ────────────────────────────────────────────
// `appdetails` returns { "<appid>": { success, data } }. `success:false` is
// a real, common answer (delisted or region-blocked app) — cache a row for
// it anyway so we don't retry a dead appid on every page load.
async function fetchAppDetails(appid: number, cc: string, until: number): Promise<AnyRec | null> {
  const body = await steamRead(`${STORE}/api/appdetails?appids=${appid}&cc=${encodeURIComponent(cc)}&l=english`, {}, until)
  const entry = body[String(appid)]
  // Without the app's own entry nothing was said about it: caching that would call a game delisted for two weeks.
  if (!entry || typeof entry.success !== 'boolean') throw unreadableAnswer('Steam')
  return entry.success ? (entry.data ?? null) : null
}

async function fetchAppReviews(appid: number): Promise<AnyRec | null> {
  // `filter` is deliberately left at its default (relevance): with
  // `recent`/`updated` Steam drops the aggregate totals from query_summary
  // and returns only num_reviews, which is the one thing we don't want.
  const body = await steamRead(`${STORE}/appreviews/${appid}?json=1&num_per_page=0&language=all&purchase_type=all`)
  return body.query_summary ?? null
}

function detailsRow(appid: number, data: AnyRec | null) {
  return {
    appid,
    name: data?.name ?? null,
    type: data?.type ?? null,
    genres: Array.isArray(data?.genres) ? data.genres.map((g: AnyRec) => g.description).filter(Boolean) : null,
    metacritic_score: (data?.metacritic as AnyRec | null | undefined)?.score ?? null,
    is_free: data?.is_free ?? null,
    details: data,                       // null for a delisted app — cached as a tombstone
    details_fetched_at: new Date().toISOString(),
  }
}

Deno.serve(async (req: Request) => {
  const until = Date.now() + RUN_MS
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  // Owner lock: platform JWT verification only proves "some project JWT"
  // (even the public anon key), so the caller is checked here too.
  const authHeader = req.headers.get('authorization') ?? ''
  const { data: { user } } = await db().auth.getUser(authHeader.replace('Bearer ', ''))
  if (!user) return json({ error: 'Unauthorized' }, 401)
  if (!(await isAppUser(user.id))) return json({ error: 'forbidden' }, 403)

  const apiKey = Deno.env.get('STEAM_API_KEY')
  const steamId = Deno.env.get('STEAM_ID64')

  let body: { action?: Action; appid?: number; appids?: number[]; cc?: string } = {}
  try { body = await req.json() } catch { /* empty */ }
  const { action, appid } = body

  // The two store endpoints are public — they work without a Steam API key,
  // so they must stay reachable even before the Vault secrets are set.
  const needsKey = action !== 'app_details' && action !== 'app_reviews' && action !== 'current_players'
  if (needsKey && (!apiKey || !steamId)) return json({ error: 'not_configured' })

  try {
    switch (action) {
      case 'profile': {
        const r = await steamGet('/ISteamUser/GetPlayerSummaries/v2/', { steamids: steamId! }, apiKey!)
        if (!Array.isArray(r.response?.players)) throw unreadableAnswer('Steam')
        return json({ player: r.response.players[0] ?? null })
      }

      case 'owned_games': {
        // include_extended_appinfo adds has_dlc/has_workshop/sort_as/
        // content_descriptorids — free, same request.
        const r = await steamGet('/IPlayerService/GetOwnedGames/v1/', {
          steamid: steamId!,
          include_appinfo: '1', include_played_free_games: '1', include_extended_appinfo: '1',
        }, apiKey!)
        // A private profile answers an empty `response`; no `response` at all is no answer about the library.
        if (!r.response || typeof r.response !== 'object') throw unreadableAnswer('Steam')
        const games = r.response.games ?? []
        return json({ games, count: r?.response?.game_count ?? games.length })
      }

      // NOTE: no `recent_games` action. GetRecentlyPlayedGames is a strict
      // subset of GetOwnedGames (same fields plus a count) and the client
      // derives its "last 2 weeks" strip from `playtime_2weeks`, which the
      // owned-games payload already carries — one fewer round trip.

      case 'achievements': {
        if (!appid) return json({ error: 'appid required' }, 400)
        // Without `l` Steam returns only apiname/achieved/unlocktime — no
        // display name or description. The schema call supplies the icons
        // and the real total; the global-percentage call (no key needed)
        // supplies rarity. All three join on the achievement's own key.
        const [achRes, schemaRes, globalRes] = await Promise.all([
          steamGet('/ISteamUserStats/GetPlayerAchievements/v1/', {
            steamid: steamId!, appid: String(appid), l: 'english',
          }, apiKey!).catch((e: unknown) => {
            // Steam says no to a private profile and to a game without achievements (400/403): that is the note below.
            // Steam being down, busy or slow is said as such, never as "private profile".
            if (isPassing(e)) throw e
            return null
          }),
          steamGet('/ISteamUserStats/GetSchemaForGame/v2/', {
            appid: String(appid), l: 'english',
          }, apiKey!).catch(() => null),
          steamGet('/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/', {
            gameid: String(appid),
          }).catch(() => null),
        ])

        if (!achRes?.playerstats?.success) {
          return json({
            achievements: [],
            note: achRes?.playerstats?.error ?? 'unavailable (private profile or no achievements for this game)',
          })
        }

        const schema = new Map<unknown, AnyRec>()
        for (const a of schemaRes?.game?.availableGameStats?.achievements ?? []) schema.set(a.name, a)
        const rarity = new Map<unknown, number>()
        for (const a of globalRes?.achievementpercentages?.achievements ?? []) {
          rarity.set(a.name, typeof a.percent === 'string' ? parseFloat(a.percent) : a.percent)
        }

        const achievements = (achRes.playerstats.achievements ?? []).map((a: AnyRec) => {
          const s = schema.get(a.apiname)
          return {
            apiname: a.apiname,
            achieved: !!a.achieved,
            unlocktime: a.unlocktime || null,
            displayName: s?.displayName ?? a.name ?? a.apiname,
            description: s?.description ?? a.description ?? '',
            icon: s?.icon ?? null,
            icongray: s?.icongray ?? null,
            hidden: !!s?.hidden,
            globalPercent: rarity.get(a.apiname) ?? null,
          }
        })
        return json({ achievements, total: achievements.length })
      }

      case 'level_badges': {
        const failed: unknown[] = []
        const orNull = (e: unknown) => { failed.push(e); return null }
        const [levelRes, badgesRes] = await Promise.all([
          steamGet('/IPlayerService/GetSteamLevel/v1/', { steamid: steamId! }, apiKey!).catch(orNull),
          steamGet('/IPlayerService/GetBadges/v1/', { steamid: steamId! }, apiKey!).catch(orNull),
        ])
        // One missing is shown without it; both because Steam is down is said, not shown as "no level".
        if (failed.length === 2 && isPassing(failed[0])) throw failed[0]
        return json({
          level: levelRes?.response?.player_level ?? null,
          badges: badgesRes?.response?.badges ?? [],
          xp: badgesRes?.response?.player_xp ?? null,
          xpToNextLevel: badgesRes?.response?.player_xp_needed_to_level_up ?? null,
        })
      }

      // ── Store metadata, cached in `steam_apps` (migration 092) ────────
      case 'app_details': {
        const ids = [...new Set((body.appids ?? (appid ? [appid] : [])).filter(n => Number.isFinite(n)))]
        if (!ids.length) return json({ apps: [], missing: [] })
        const cc = body.cc || 'no'
        const supabase = db()

        const { data: cached, error } = await supabase
          .from('steam_apps').select('*').in('appid', ids)
        // A missing table (migration 092 not applied) must not take the
        // whole tab down — fall through to a live fetch with no caching.
        const cacheOk = !error
        const byId = new Map<number, AnyRec>()
        for (const row of cached ?? []) byId.set(row.appid, row)

        const cutoff = Date.now() - DETAILS_TTL_MS
        const stale = ids.filter(id => {
          const row = byId.get(id)
          if (!row) return true
          const at = row.details_fetched_at ? Date.parse(String(row.details_fetched_at)) : 0
          return at < cutoff
        })

        const toFetch = stale.slice(0, MAX_STORE_FETCHES_PER_CALL)
        // Ids we could not resolve this call. `missing` MUST carry both the
        // over-the-cap remainder AND anything whose live fetch failed — an
        // appid that is silently absent from both `apps` and `missing` is
        // indistinguishable from a delisted game on the client, which would
        // report a transient rate limit as a permanent store removal.
        const failed: number[] = []
        for (const id of toFetch) {
          try {
            const data = await fetchAppDetails(id, cc, until)
            const row = detailsRow(id, data)
            byId.set(id, { ...(byId.get(id) ?? {}), ...row })
            if (cacheOk) await supabase.from('steam_apps').upsert(row, { onConflict: 'appid' })
          } catch {
            // Rate limit or a transient store error — report the appid in
            // `missing` so the client can retry rather than caching a lie.
            // A stale cached row is still better than nothing, so only count
            // it as missing when we have no row for it at all.
            if (!byId.has(id)) failed.push(id)
          }
        }

        return json({
          apps: ids.map(id => byId.get(id)).filter(Boolean),
          missing: [...stale.slice(MAX_STORE_FETCHES_PER_CALL), ...failed],
          cached: cacheOk,
        })
      }

      case 'app_reviews': {
        if (!appid) return json({ error: 'appid required' }, 400)
        const supabase = db()
        const { data: row, error } = await supabase
          .from('steam_apps').select('*').eq('appid', appid).maybeSingle()
        const cacheOk = !error

        const at = row?.reviews_fetched_at ? Date.parse(row.reviews_fetched_at) : 0
        if (row && at > Date.now() - REVIEWS_TTL_MS) {
          return json({ reviews: {
            review_score: row.review_score,
            review_score_desc: row.review_score_desc,
            total_positive: row.review_total_positive,
            total_negative: row.review_total_negative,
            total_reviews: row.review_total,
          } })
        }

        const summary = await fetchAppReviews(appid)
        if (!summary) return json({ reviews: null })
        if (cacheOk) {
          await supabase.from('steam_apps').upsert({
            appid,
            review_score: summary.review_score ?? null,
            review_score_desc: summary.review_score_desc ?? null,
            review_total_positive: summary.total_positive ?? null,
            review_total_negative: summary.total_negative ?? null,
            review_total: summary.total_reviews ?? null,
            reviews_fetched_at: new Date().toISOString(),
          }, { onConflict: 'appid' })
        }
        return json({ reviews: summary })
      }

      case 'current_players': {
        // Deliberately NOT cached and never called automatically — the UI
        // asks for this on an explicit tap in the detail modal.
        if (!appid) return json({ error: 'appid required' }, 400)
        const r = await steamGet('/ISteamUserStats/GetNumberOfCurrentPlayers/v1/', { appid: String(appid) })
        return json({ playerCount: r?.response?.result === 1 ? (r.response.player_count ?? null) : null })
      }

      default:
        return json({ error: 'unknown action' }, 400)
    }
  } catch (e) {
    // 200 for what Steam did: the app reads `error` from a 200 and shows it; from a 502 it only sees "non-2xx".
    return json({ error: String((e as Error).message ?? e) }, e instanceof ServiceError ? 200 : 502)
  }
})
