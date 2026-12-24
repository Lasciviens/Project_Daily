// igdb-api — IGDB (igdb.com, owned by Twitch) for game length, ratings and a
// link to each game's page. Separate from ScreenScraper on purpose: its own
// match marker (games.igdb_id) and its own columns (migration 121); it never
// writes a title, cover, description or any column another source owns.
//
// Auth to IGDB: a Twitch app's Client ID + Client Secret (Edge Function
// secrets IGDB_CLIENT_ID / IGDB_CLIENT_SECRET) are exchanged for an app access
// token (OAuth client credentials, POST id.twitch.tv/oauth2/token), kept in
// memory until it expires. Every IGDB call sends `Client-ID` + `Authorization:
// Bearer`. IGDB refuses browsers (no CORS), so this proxy is required.
// Limits (api-docs.igdb.com): 4 requests per second, 8 open at once, ≤ 500
// rows per query, ≤ 10 queries per /multiquery. Calls here run one at a time,
// at least 260 ms apart, and retry once on 429.
//
// Browser JWT (`verify_jwt` ON); the caller is resolved with auth.getUser and
// every write is scoped to that user. Without the secrets every action answers
// { error: 'not_configured' } — safe to deploy first.
//
// Actions
//   status                       → { configured }
//   match   { items ≤ 50 }       → candidates per row (Steam rows by app id first)
//   search  { query }            → candidates for one free-text search
//   apply   { items ≤ 50 }       → fetch each picked game's data and save it
//   refresh { offset }           → re-fetch ratings/lengths for ≤ 200 matched rows
//   unlink  { game_id }          → clear a row's IGDB match and data
//
// Field names are IGDB's documented v4 ones (games, game_time_to_beats,
// external_games, external_game_sources); `category` and `collection` are
// deprecated there and are not used.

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

const API = 'https://api.igdb.com/v4'
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// deno-lint-ignore no-explicit-any
type AnyRec = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- loose outside JSON, read field by field all through this function

// ─── Token + rate limit ─────────────────────────────────────────────────────

let token: { value: string; expires: number } | null = null

// How long one IGDB query and one token request get, a second try included (every call here only reads), and when a
// request stops asking: the platform stops a run at 150 s, and a match asks IGDB up to 100 times, one after another.
const IGDB_CALL_MS = 15_000
const RUN_MS = 120_000

async function appToken(until: number, force = false): Promise<string> {
  if (!force && token && token.expires > Date.now() + 60_000) return token.value
  const id = Deno.env.get('IGDB_CLIENT_ID')!, secret = Deno.env.get('IGDB_CLIENT_SECRET')!
  // Twitch's documented form: the three parameters in an x-www-form-urlencoded
  // body, so the secret is never in a URL (dev.twitch.tv, checked 26.10.2026).
  const form = new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' })
  // An app token is new each time and ends no other, so asking twice is harmless.
  const r = await callService('https://id.twitch.tv/oauth2/token', {
    method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  }, { service: 'Twitch', limitMs: IGDB_CALL_MS, until, again: 'read' })
  if (r.status === 400 || r.status === 403) throw new Error('Twitch refused the IGDB Client ID / Secret — check the two secrets.')
  if (!r.ok) throw serviceFailure(r)
  const b = r.json() as AnyRec | null
  if (typeof b?.access_token !== 'string' || !b.access_token) throw unreadableAnswer('Twitch')
  token = { value: b.access_token, expires: Date.now() + (Number(b.expires_in) || 3600) * 1000 }
  return token.value
}

let lastCall = 0
async function igdb(endpoint: string, body: string, until: number, retried = false): Promise<AnyRec[]> {
  const wait = lastCall + 260 - Date.now()
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastCall = Date.now()
  const r = await callService(`${API}/${endpoint}`, {
    method: 'POST',
    headers: {
      'Client-ID': Deno.env.get('IGDB_CLIENT_ID')!,
      Authorization: `Bearer ${await appToken(until)}`,
      Accept: 'application/json',
    },
    body,
  }, { service: 'IGDB', limitMs: IGDB_CALL_MS, until, again: 'read' })
  if (r.status === 401 && !retried) {
    await appToken(until, true)
    return igdb(endpoint, body, until, true)
  }
  if (!r.ok) throw serviceFailure(r, 'app token')
  const rows = r.json()
  if (!Array.isArray(rows)) throw unreadableAnswer('IGDB')
  return rows as AnyRec[]
}

/** Up to 10 named queries in one request; returns name → rows. */
async function multi(queries: { name: string; endpoint: string; body: string }[], until: number): Promise<Map<string, AnyRec[]>> {
  const out = new Map<string, AnyRec[]>()
  for (let i = 0; i < queries.length; i += 10) {
    const part = queries.slice(i, i + 10)
    const body = part.map(q => `query ${q.endpoint} "${q.name}" {\n${q.body}\n};`).join('\n')
    const res = await igdb('multiquery', body, until)
    // A query whose answer isn't a list (an error inside the batch) is left
    // out, so the caller reports it as a failed lookup instead of "no match".
    for (const x of res) if (Array.isArray(x?.result)) out.set(String(x.name), x.result)
  }
  return out
}

// ─── Shapes ─────────────────────────────────────────────────────────────────

const CANDIDATE_FIELDS = 'fields name,slug,first_release_date,platforms.name,alternative_names.name,cover.image_id,game_type.type,total_rating_count;'

function toCandidate(g: AnyRec) {
  const year = g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null
  const platforms: AnyRec[] = Array.isArray(g.platforms) ? g.platforms.filter((p: unknown) => p && typeof p === 'object') : []
  return {
    id: Number(g.id),
    name: String(g.name ?? ''),
    slug: g.slug ?? null,
    year,
    platformIds: platforms.map(p => Number(p.id)).filter(Number.isFinite),
    platformNames: platforms.map(p => String(p.name ?? '')).filter(Boolean),
    altNames: Array.isArray(g.alternative_names) ? g.alternative_names.map((a: AnyRec) => String(a?.name ?? '')).filter(Boolean).slice(0, 12) : [],
    coverId: g.cover?.image_id ?? null,
    type: g.game_type?.type ?? null,
    ratingCount: Number(g.total_rating_count) || 0,
  }
}

const DETAIL_FIELDS = [
  'name', 'slug', 'url', 'first_release_date', 'summary', 'hypes',
  'rating', 'rating_count', 'aggregated_rating', 'aggregated_rating_count', 'total_rating', 'total_rating_count',
  'cover.image_id', 'game_type.type', 'genres.name', 'themes.name', 'game_modes.name', 'player_perspectives.name',
  'franchises.name', 'collections.name', 'game_engines.name', 'platforms.name',
  'involved_companies.company.name', 'involved_companies.developer', 'involved_companies.publisher',
  'similar_games.name', 'similar_games.slug', 'similar_games.cover.image_id',
].join(',')

const names = (v: unknown, max = 12): string[] =>
  Array.isArray(v) ? v.map(x => String((x as AnyRec)?.name ?? '')).filter(Boolean).slice(0, max) : []
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const int = (v: unknown) => { const n = num(v); return n == null ? null : Math.round(n) }

/** The columns migration 121 adds, from one IGDB game + its time to beat. */
function toColumns(g: AnyRec, ttb: AnyRec | undefined, now: string) {
  const companies: AnyRec[] = Array.isArray(g.involved_companies) ? g.involved_companies : []
  const company = (k: 'developer' | 'publisher') =>
    [...new Set(companies.filter(c => c?.[k]).map(c => String(c?.company?.name ?? '')).filter(Boolean))].slice(0, 6)
  const similar = Array.isArray(g.similar_games)
    ? g.similar_games.filter((s: unknown) => s && typeof s === 'object').slice(0, 10)
        .map((s: AnyRec) => ({ id: Number(s.id), name: String(s.name ?? ''), slug: s.slug ?? null, cover: s.cover?.image_id ?? null }))
    : []
  return {
    igdb_id: Number(g.id),
    igdb_slug: g.slug ?? null,
    igdb_url: typeof g.url === 'string' ? g.url : null,
    igdb_fetched_at: now,
    igdb_rating: num(g.rating),
    igdb_rating_count: int(g.rating_count),
    igdb_critic_rating: num(g.aggregated_rating),
    igdb_critic_count: int(g.aggregated_rating_count),
    igdb_total_rating: num(g.total_rating),
    igdb_total_count: int(g.total_rating_count),
    ttb_main_seconds: int(ttb?.hastily),
    ttb_extra_seconds: int(ttb?.normally),
    ttb_full_seconds: int(ttb?.completely),
    ttb_count: int(ttb?.count),
    igdb_data: {
      v: 1,
      name: g.name ?? null,
      year: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null,
      released: g.first_release_date ? new Date(g.first_release_date * 1000).toISOString().slice(0, 10) : null,
      type: g.game_type?.type ?? null,
      summary: typeof g.summary === 'string' ? g.summary.slice(0, 2000) : null,
      cover: g.cover?.image_id ?? null,
      hypes: int(g.hypes),
      genres: names(g.genres), themes: names(g.themes), modes: names(g.game_modes),
      perspectives: names(g.player_perspectives), franchises: names(g.franchises), collections: names(g.collections),
      engines: names(g.game_engines), platforms: names(g.platforms, 20),
      developers: company('developer'), publishers: company('publisher'),
      similar,
    },
  }
}

type Columns = ReturnType<typeof toColumns>
type Details = Omit<Columns, 'ttb_main_seconds' | 'ttb_extra_seconds' | 'ttb_full_seconds' | 'ttb_count'> & Partial<Columns>
const withoutTimes = ({ ttb_main_seconds: _m, ttb_extra_seconds: _e, ttb_full_seconds: _f, ttb_count: _c, ...rest }: Columns): Details => { void _m; void _e; void _f; void _c; return rest }

/** Every game in `ids` with its time to beat, in as few requests as possible. */
async function fetchDetails(ids: number[], until: number): Promise<Map<number, Details>> {
  const out = new Map<number, Details>()
  const now = new Date().toISOString()
  for (let i = 0; i < ids.length; i += 250) {
    const part = [...new Set(ids.slice(i, i + 250))]
    const list = part.join(',')
    const res = await multi([
      { name: 'games', endpoint: 'games', body: `fields ${DETAIL_FIELDS}; where id = (${list}); limit 500;` },
      { name: 'ttb', endpoint: 'game_time_to_beats', body: `fields game_id,hastily,normally,completely,count; where game_id = (${list}); limit 500;` },
    ], until)
    // Without the games the picks would read "IGDB has no game with that id".
    if (!res.has('games')) throw unreadableAnswer('IGDB')
    const ttb = new Map<number, AnyRec>()
    for (const t of res.get('ttb') ?? []) ttb.set(Number(t.game_id), t)
    for (const g of res.get('games') ?? []) {
      const columns = toColumns(g, ttb.get(Number(g.id)), now)
      // The times to beat missing from the answer (not empty: missing) leave the stored ones as they are.
      out.set(Number(g.id), res.has('ttb') ? columns : withoutTimes(columns))
    }
  }
  return out
}

let steamSource: number | null = null
async function steamSourceId(until: number): Promise<number> {
  if (steamSource != null) return steamSource
  try {
    const r = await igdb('external_game_sources', 'fields name; where name = "Steam"; limit 5;', until)
    steamSource = r[0]?.id != null ? Number(r[0].id) : 1
  } catch {
    // The source ids kept the values of the old `category` enum (Steam = 1).
    steamSource = 1
  }
  return steamSource
}

/** Apicalypse string literal: no quotes or backslashes, one line. */
const quoted = (s: string) => `"${s.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)}"`

// ─── Handler ────────────────────────────────────────────────────────────────

const NO_TIMES = { ttb_main_seconds: null, ttb_extra_seconds: null, ttb_full_seconds: null, ttb_count: null }

interface MatchItem { game_id: string; query: string; fallback?: string | null; steam_appid?: number | null }
interface ApplyItem { game_id: string; igdb_id: number; match: 'steam' | 'exact' | 'picked' }

const CLEAR = {
  igdb_id: null, igdb_slug: null, igdb_url: null, igdb_match: null, igdb_matched_at: null, igdb_fetched_at: null,
  igdb_rating: null, igdb_rating_count: null, igdb_critic_rating: null, igdb_critic_count: null,
  igdb_total_rating: null, igdb_total_count: null,
  ttb_main_seconds: null, ttb_extra_seconds: null, ttb_full_seconds: null, ttb_count: null, igdb_data: null,
}

const isMissingColumn = (e: AnyRec | null) => e?.code === '42703' || e?.code === 'PGRST204'

Deno.serve(async (req: Request) => {
  const until = Date.now() + RUN_MS
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const auth = req.headers.get('authorization')
  if (!auth) return json({ error: 'Missing authorization header' }, 401)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data: { user }, error: authError } = await db.auth.getUser(auth.replace('Bearer ', ''))
  if (authError || !user) return json({ error: 'Invalid token' }, 401)
  if (!(await isAppUser(user.id))) return json({ error: 'forbidden' }, 403)

  let body: AnyRec = {}
  try { body = await req.json() } catch { /* empty */ }
  const action = String(body.action ?? '')
  const configured = !!Deno.env.get('IGDB_CLIENT_ID') && !!Deno.env.get('IGDB_CLIENT_SECRET')
  if (action === 'status') return json({ configured })
  if (!configured) return json({ error: 'not_configured' })

  try {
    if (action === 'search') {
      const q = String(body.query ?? '').trim()
      if (q.length < 2) return json({ candidates: [] })
      const rows = await igdb('games', `search ${quoted(q)}; ${CANDIDATE_FIELDS} where version_parent = null; limit 20;`, until)
      return json({ candidates: rows.map(toCandidate) })
    }

    if (action === 'match') {
      const items: MatchItem[] = (Array.isArray(body.items) ? body.items : []).slice(0, 50)
        .filter((x: AnyRec) => typeof x?.game_id === 'string')
      // 1 · Steam rows by app id (one query for all of them).
      const steamIds = items.map(x => Number(x.steam_appid)).filter(n => Number.isInteger(n) && n > 0)
      const bySteam = new Map<string, number>()
      if (steamIds.length) {
        const src = await steamSourceId(until)
        const ext = await igdb('external_games',
          `fields game,uid; where external_game_source = ${src} & uid = (${steamIds.map(n => `"${n}"`).join(',')}); limit 500;`, until)
        for (const e of ext) if (e.game != null && e.uid != null && !bySteam.has(String(e.uid))) bySteam.set(String(e.uid), Number(e.game))
      }
      const steamGames = new Map<number, ReturnType<typeof toCandidate>>()
      if (bySteam.size) {
        const rows = await igdb('games', `${CANDIDATE_FIELDS} where id = (${[...new Set(bySteam.values())].join(',')}); limit 500;`, until)
        for (const g of rows) steamGames.set(Number(g.id), toCandidate(g))
      }
      // 2 · Everything else (and Steam ids IGDB doesn't know) by title — one
      // /games search per game. Not a /multiquery: IGDB answers a `search`
      // inside a multiquery with nothing (checked live 07.10.2026 — every
      // title came back unanswered while the same search alone found it).
      const results: AnyRec[] = []
      const searchOne = async (q: string) => (await igdb('games', `search ${quoted(q)}; ${CANDIDATE_FIELDS} where version_parent = null; limit 10;`, until)).map(toCandidate)
      for (const x of items) {
        const gid = x.steam_appid ? bySteam.get(String(x.steam_appid)) : undefined
        const steam = gid != null ? steamGames.get(gid) ?? null : null
        if (steam) { results.push({ game_id: x.game_id, steam, candidates: [steam] }); continue }
        const q = String(x.query ?? '').trim()
        if (q.length < 2) { results.push({ game_id: x.game_id, steam: null, candidates: [] }); continue }
        try {
          let rows = await searchOne(q)
          // A second, shorter search (the title before its subtitle) when the first finds nothing.
          const fb = String(x.fallback ?? '').trim()
          if (!rows.length && fb.length >= 3 && fb !== q) rows = await searchOne(fb)
          results.push({ game_id: x.game_id, steam: null, candidates: rows })
        } catch (e) {
          // A failed lookup stays a failure (try again), never "no match".
          results.push({ game_id: x.game_id, steam: null, candidates: [], error: (e as Error).message.slice(0, 200) })
        }
      }
      return json({ results })
    }

    if (action === 'apply') {
      const items: ApplyItem[] = (Array.isArray(body.items) ? body.items : []).slice(0, 50)
        .filter((x: AnyRec) => typeof x?.game_id === 'string' && Number.isInteger(Number(x?.igdb_id)))
      const details = await fetchDetails(items.map(x => Number(x.igdb_id)), until)
      const now = new Date().toISOString()
      const saved: AnyRec[] = []
      const failed: AnyRec[] = []
      for (const x of items) {
        const cols = details.get(Number(x.igdb_id))
        if (!cols) { failed.push({ game_id: x.game_id, reason: 'IGDB has no game with that id' }); continue }
        const match = ['steam', 'exact', 'picked'].includes(x.match) ? x.match : 'picked'
        // A new pick never keeps the times of the game it had before.
        const { error } = await db.from('games').update({ ...NO_TIMES, ...cols, igdb_match: match, igdb_matched_at: now })
          .eq('id', x.game_id).eq('user_id', user.id)
        if (error) {
          if (isMissingColumn(error)) return json({ error: 'not_migrated' })
          failed.push({ game_id: x.game_id, reason: error.message })
        } else saved.push({ game_id: x.game_id, igdb_id: cols.igdb_id, name: cols.igdb_data.name, ttb_extra_seconds: cols.ttb_extra_seconds ?? null, igdb_total_rating: cols.igdb_total_rating })
      }
      return json({ saved, failed })
    }

    if (action === 'refresh') {
      const offset = Math.max(0, Number(body.offset) || 0)
      const { data, error } = await db.from('games').select('id, igdb_id').eq('user_id', user.id)
        .not('igdb_id', 'is', null).order('id').range(offset, offset + 199)
      if (error) return json(isMissingColumn(error) ? { error: 'not_migrated' } : { error: error.message })
      const rows = data ?? []
      const details = await fetchDetails(rows.map(r => Number(r.igdb_id)), until)
      let updated = 0
      for (const r of rows) {
        const cols = details.get(Number(r.igdb_id))
        if (!cols) continue
        const { error: e } = await db.from('games').update(cols).eq('id', r.id).eq('user_id', user.id)
        if (!e) updated++
      }
      return json({ updated, done: rows.length < 200, next: offset + rows.length })
    }

    if (action === 'unlink') {
      const id = String(body.game_id ?? '')
      const { error } = await db.from('games').update(CLEAR).eq('id', id).eq('user_id', user.id)
      if (error) return json(isMissingColumn(error) ? { error: 'not_migrated' } : { error: error.message })
      return json({ ok: true })
    }

    return json({ error: `Unknown action ${action}` }, 400)
  } catch (e) {
    return json({ error: (e as Error).message ?? 'IGDB request failed' }, 502)
  }
})
