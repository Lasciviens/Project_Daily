// trakt-api — the app's door to Trakt (docs/trakt/REFERENCE.md).
//
// Connect (OAuth code exchange), status, disconnect (revoke), a read-only
// `snapshot` of everything Trakt holds, `import` (the first import: the
// outbox is sent, the app-only facts go to Trakt FIRST, then Trakt → library;
// only a fully successful import stamps `imported_at`) and `sync` (phases
// 3–4), which refuses to run until that first import has finished, since it
// treats Trakt as the truth and would otherwise wipe app-only data:
//   1. send the outbox — every app change to a Trakt-held fact, queued by the
//      migration-117 triggers — oldest first, at Trakt's one write per second;
//   2. read GET /sync/last_activities; only when something changed, read
//      Trakt and mirror it into the library (additions AND removals), leaving
//      alone any item whose change is still waiting in the outbox;
//   3. notes (migration 136): personal_note on a movie/show IS its Trakt note.
//      The outbox sends note changes one title at a time (POST/PUT/DELETE
//      /notes); the full three-way comparison (traktNotes.ts) runs when
//      Trakt's notes changed, on Sync now, at the import, and once after 136.
// The plans are pure modules in src/features/media/trakt/, GENERATED into the
// shared region further down by scripts/sync-trakt-shared.mjs. Library writes
// go through a client that sends `x-trakt-sync: 1`, which the outbox triggers
// skip, so the sync never queues its own writes.
//
// Follows: a follow's linked Trakt list gets the follow's new films; a film
// Trakt did not take (its 420 account limit, an error) waits in
// media_follows.pending_list_ids and is sent again at the next check.
//
// Auth (verify_jwt OFF, checked here): a browser user JWT (resolved with
// `supabase.auth.getUser`, the psn-api / calendar-oauth pattern), or the cron's
// `x-sync-secret: <TRAKT_SYNC_SECRET>`, which acts as HEVY_USER_ID and may only
// run `sync`. The service-role client reads/writes `trakt_tokens` for that user
// only; the Client Secret never leaves this function. New titles need
// TMDB_READ_TOKEN (TMDB's v4 "API Read Access Token", sent as a Bearer header — never in a URL).
//
// Trakt facts this relies on (developer.trakt.tv guides and openapi.json,
// checked 26.10.2026): access tokens last 7 days and are refreshed from the
// refresh token (single use: each refresh returns a new one); GET is limited
// to 500 calls / 5 min per user, POST to one per second; paginated endpoints
// report X-Pagination-Page-Count. Every sign-in request (authorize, token,
// refresh, revoke) goes to auth.trakt.tv, never the API host.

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

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info, x-sync-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

type AnyRec = Record<string, unknown>
type Action = 'authorize_url' | 'connect' | 'status' | 'disconnect' | 'snapshot' | 'import' | 'sync'
  | 'ratings' | 'follows_check' | 'playback' | 'playback_remove' | 'calendar' | 'lists' | 'list_items' | 'list_create' | 'list_delete' | 'list_add' | 'list_remove' | 'list_reorder' | 'held_keep'

const API = 'https://api.trakt.tv'
// Trakt's OpenAPI gives every /oauth/* path the server https://auth.trakt.tv:
// "Use the https://auth.trakt.tv hostname for all OAuth requests ... Do not
// use the API hostname for these requests."
const AUTH = 'https://auth.trakt.tv'
const AUTHORIZE = `${AUTH}/oauth/authorize`
const CLIENT_ID = () => Deno.env.get('TRAKT_CLIENT_ID') ?? ''
const CLIENT_SECRET = () => Deno.env.get('TRAKT_CLIENT_SECRET') ?? ''
// The only places Trakt may send the user back to (the Trakt app's own list).
const REDIRECTS = ['https://lasciviens.github.io/Project_Daily/', 'http://localhost:5173/Project_Daily/']

/** What Trakt answered, kept for the error report the app can copy (never a token). */
interface TraktDetail { path: string; status: number; body: string; at: string }

/** The last error a dead sign-in leaves on the card; `status` turns it into a Connect again button. */
const REAUTH_MESSAGE = 'Trakt needs to be connected again — tap Connect again (changes waiting to be sent are kept).'

class TraktError extends Error {
  constructor(public status: number, message: string, public detail?: TraktDetail) { super(message) }
}

const WHAT: [RegExp, string][] = [
  [/\/notes/, 'your notes'],
  [/favorites/, 'your favorites'], [/watchlist/, 'your watchlist'], [/watched/, 'your watched history'],
  [/ratings/, 'your ratings'], [/playback/, 'Continue watching'], [/hidden\/dropped/, 'your dropped shows'],
  [/last_activities/, 'what changed on Trakt'], [/lists/, 'your lists'], [/calendars/, 'your calendar'],
  [/history/, 'your watch history'], [/oauth/, 'the sign-in'],
]

/** A Trakt failure in plain words — what we asked for, what went wrong, what to do. */
function traktFailure(path: string, status: number, body: string): TraktError {
  const clean = path.split('?')[0]
  const what = WHAT.find(([re]) => re.test(clean))?.[1] ?? 'Trakt'
  const message = status >= 500
    ? `Trakt's server failed while sending ${what} (HTTP ${status}). The problem is on Trakt's side and usually passes — try again in a few minutes.`
    : status === 403 ? `Trakt refused to send ${what} (HTTP 403) — the app's access may have been revoked; reconnect Trakt in Settings.`
    : status === 404 ? `Trakt could not find ${what} (HTTP 404).`
    : `Trakt rejected the request for ${what} (HTTP ${status}).`
  return new TraktError(status, message, { path: clean, status, body: body.replace(/\s+/g, ' ').slice(0, 300), at: new Date().toISOString() })
}

/** The access token of one request, and when that request must have ended: no call starts after it, none lasts past it. */
interface Access { bearer: string; until: number }

function headers(token?: Access): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    'trakt-api-version': '2',
    'trakt-api-key': CLIENT_ID(),
    'User-Agent': 'LascisBoard/1.0',
  }
  if (token) h.Authorization = `Bearer ${token.bearer}`
  return h
}

// How long one Trakt call gets, a read's second try included (a page of watched shows is a big answer). The sign-in is
// asked once and never again: Trakt swaps the refresh token when it renews, so an answer cut off may have ended the stored sign-in, and asking again with
// the old token can't bring it back.
const TRAKT_CALL_MS = 30_000
const TRAKT_SIGN_IN_MS = 30_000

/** What Trakt's failed answer means: its own words for a 429 (how long to wait), ours for the rest. */
function traktRefusal(path: string, answer: ServiceAnswer): TraktError {
  if (answer.status === 429) return new TraktError(429, serviceFailure(answer).message)
  return traktFailure(path, answer.status, answer.text())
}

async function oauth(path: string, body: AnyRec): Promise<AnyRec> {
  const answer = await callService(`${AUTH}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body), redirect: 'error' },
    { service: 'Trakt', limitMs: TRAKT_SIGN_IN_MS, again: 'never' })
  if (!answer.ok) throw traktRefusal(path, answer)
  return answer.bytes.byteLength ? (answer.json() ?? {}) as AnyRec : {}
}

interface Answer { data: unknown; /** How many pages and rows there are in all, as Trakt counts them (null: it did not say). */ pages: number | null; items: number | null }

async function get(path: string, token: Access): Promise<Answer> {
  // A Trakt 5xx is often a blip: one retry before giving up (callService), also for a lost connection and a short 429.
  const answer = await callService(`${API}${path}`, { headers: headers(token) }, { service: 'Trakt', limitMs: TRAKT_CALL_MS, until: token.until })
  if (!answer.ok) throw traktRefusal(path, answer)
  const count = (name: string) => { const n = Number(answer.headers.get(name) ?? NaN); return Number.isInteger(n) && n >= 0 ? n : null }
  return { data: answer.json(), pages: count('X-Pagination-Page-Count'), items: count('X-Pagination-Item-Count') }
}

/** What tells two rows of a list apart: their own id (a note's is its note's), else their title's Trakt id. */
function rowKey(r: AnyRec): string {
  const o = (r?.movie ?? r?.show ?? r?.episode ?? r) as AnyRec | null
  return String(r?.id ?? (r?.note as AnyRec | undefined)?.id ?? (o?.ids as AnyRec | undefined)?.trakt ?? JSON.stringify(r))
}

/**
 * Every page of a (possibly) paginated endpoint, and whether that is the `whole` list. What a mirror reads here decides
 * what it removes, so an answer that isn't a list, and a page Trakt itself counts that came back without a row, is an
 * error. The page count is the latest one Trakt named: a list may grow while it is read. `whole` is false when
 *   · Trakt counted another number of rows than came (X-Pagination-Item-Count; a row that came twice counts once), or
 *     its count changed from page to page: a row may have moved to a page read before;
 *   · nothing says how many rows there are, and the list has several pages or exactly a full one.
 * Then nothing may be removed because it is missing here (holdBack, shortHistories, notes, favorites).
 */
async function getList(path: string, token: Access, limit = 250): Promise<{ rows: AnyRec[]; whole: boolean }> {
  const sep = path.includes('?') ? '&' : '?'
  const clean = path.split('?')[0]
  const rows: AnyRec[] = []
  const counts = new Set<number>()
  let pages: number | null = null
  for (let n = 1; n <= (pages ?? 1); n++) {
    const r = await get(`${path}${sep}page=${n}&limit=${limit}`, token)
    if (!Array.isArray(r.data)) throw new Error(`Trakt sent something that is not a list for ${clean} — nothing was changed`)
    pages = r.pages ?? pages
    if (r.items !== null) counts.add(r.items)
    // Past 200 pages the answer would be cut short — an error, never partial data
    // (a mirror reading half a list would remove the other half).
    if (pages !== null && pages > 200) throw new Error(`Trakt answered ${pages} pages for ${clean} — more than the 200 the sync reads; nothing was changed`)
    if (!r.data.length && (n > 1 || (pages ?? 1) > 1)) throw new Error(`Trakt left out page ${n} of ${pages} for ${clean} — nothing was changed`)
    rows.push(...r.data as AnyRec[])
  }
  const whole = counts.size ? counts.size === 1 && counts.has(new Set(rows.map(rowKey)).size) : (pages ?? 1) <= 1 && (pages !== null || rows.length !== limit)
  return { rows, whole }
}

/** Every row of a list that removes nothing here by what it lacks. */
const getAll = async (path: string, token: Access, limit?: number): Promise<AnyRec[]> => (await getList(path, token, limit)).rows

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * One write. Trakt allows 1 write per second; a 429 (Trakt did nothing) is asked once more when the wait it names is
 * short. A write whose answer is lost is never sent again here: the outbox decides, after looking (addsToSend).
 */
async function write(method: 'POST' | 'PUT' | 'DELETE', path: string, token: Access, body?: AnyRec): Promise<AnyRec> {
  const answer = await callService(`${API}${path}`, { method, headers: headers(token), ...(body ? { body: JSON.stringify(body) } : {}) },
    { service: 'Trakt', limitMs: TRAKT_CALL_MS, until: token.until, again: 'busy' })
  if (answer.status === 420) {
    // X-Account-Limit names the limit (API blueprint, 420 example); it may be absent.
    const limit = answer.headers.get('X-Account-Limit')
    throw new TraktError(420, `Trakt account limit reached${limit ? ` (limit ${limit})` : ''} — a free account has a small number of lists, list items and notes; see your Trakt settings`)
  }
  // A DELETE that answers 404: it is gone already, which is what was asked.
  if (!answer.ok && !(method === 'DELETE' && answer.status === 404)) throw traktRefusal(path, answer)
  await sleep(1100)
  return method !== 'DELETE' && answer.bytes.byteLength ? (answer.json() ?? {}) as AnyRec : {}
}
function post(path: string, token: Access, body: AnyRec): Promise<AnyRec> { return write('POST', path, token, body) }
function put(path: string, token: Access, body: AnyRec): Promise<AnyRec> { return write('PUT', path, token, body) }

/** One DELETE (also a write: one per second). */
async function del(path: string, token: Access): Promise<void> { await write('DELETE', path, token) }

interface PushTitle { tmdb: number; watchedAt?: string | null; rating?: number }
interface PushEpisode { tmdb: number; season: number; episode: number; watchedAt: string | null }
interface PushBody {
  history?: { movies?: PushTitle[]; episodes?: PushEpisode[] }
  ratings?: { movies?: PushTitle[]; shows?: PushTitle[] }
  watchlistAdd?: { movies?: PushTitle[]; shows?: PushTitle[] }
  watchlistRemove?: { movies?: PushTitle[]; shows?: PushTitle[] }
  droppedAdd?: { shows?: PushTitle[] }
}

const chunk = <T,>(xs: T[], n: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}
const tmdbIds = (tmdb: number) => ({ ids: { tmdb } })

function showsWithEpisodes(eps: PushEpisode[]): AnyRec[] {
  const byShow = new Map<number, Map<number, AnyRec[]>>()
  for (const e of eps) {
    const seasons = byShow.get(e.tmdb) ?? new Map<number, AnyRec[]>()
    const list = seasons.get(e.season) ?? []
    list.push({ number: e.episode, ...(e.watchedAt ? { watched_at: e.watchedAt } : {}) })
    seasons.set(e.season, list)
    byShow.set(e.tmdb, seasons)
  }
  return [...byShow].map(([tmdb, seasons]) => ({
    ...tmdbIds(tmdb),
    seasons: [...seasons].map(([number, episodes]) => ({ number, episodes })),
  }))
}

/** Sends an import's app → Trakt changes; returns what Trakt added and could not find. */
async function push(token: Access, b: PushBody) {
  const tally: Record<string, number> = {}
  const count = (res: AnyRec, key: 'added' | 'deleted' | 'not_found', label: string) => {
    const part = (res[key] ?? {}) as AnyRec
    for (const [k, v] of Object.entries(part)) {
      const n = Array.isArray(v) ? v.length : Number(v) || 0
      if (n) { const t = `${label}.${key}.${k}`; tally[t] = (tally[t] ?? 0) + n }
    }
  }
  const movies = b.history?.movies ?? []
  for (const part of chunk(movies, 100)) {
    count(await post('/sync/history', token, { movies: part.map(m => ({ ...tmdbIds(m.tmdb), ...(m.watchedAt ? { watched_at: m.watchedAt } : {}) })) }), 'added', 'history')
  }
  for (const part of chunk(showsWithEpisodes(b.history?.episodes ?? []), 20)) {
    count(await post('/sync/history', token, { shows: part }), 'added', 'history')
  }
  const rated = [...(b.ratings?.movies ?? []).map(m => ['movies', m] as const), ...(b.ratings?.shows ?? []).map(m => ['shows', m] as const)]
  for (const part of chunk(rated, 100)) {
    const body: AnyRec = { movies: [], shows: [] }
    for (const [k, t] of part) (body[k] as AnyRec[]).push({ ...tmdbIds(t.tmdb), rating: t.rating })
    count(await post('/sync/ratings', token, body), 'added', 'ratings')
  }
  for (const [key, path, label] of [['watchlistAdd', '/sync/watchlist', 'watchlist'], ['watchlistRemove', '/sync/watchlist/remove', 'unwatchlist']] as const) {
    const w = b[key]
    const all = [...(w?.movies ?? []).map(t => ['movies', t] as const), ...(w?.shows ?? []).map(t => ['shows', t] as const)]
    for (const part of chunk(all, 100)) {
      const body: AnyRec = { movies: [], shows: [] }
      for (const [k, t] of part) (body[k] as AnyRec[]).push(tmdbIds(t.tmdb))
      const res = await post(path, token, body)
      count(res, key === 'watchlistAdd' ? 'added' : 'deleted', label)
      count(res, 'not_found', label)
    }
  }
  // Trakt's hidden "dropped" section takes shows only (API blueprint, Add Hidden Items).
  for (const part of chunk(b.droppedAdd?.shows ?? [], 100)) {
    const res = await post('/users/hidden/dropped', token, { shows: part.map(t => tmdbIds(t.tmdb)) })
    count(res, 'added', 'dropped')
    count(res, 'not_found', 'dropped')
  }
  return tally
}

// ── Normalising Trakt's objects into the compact snapshot shape ─────────────
// (mirrors src/features/media/trakt/traktTypes.ts)
function ids(o: AnyRec | undefined) {
  const i = (o?.ids ?? {}) as AnyRec
  return {
    trakt: Number(i.trakt) || 0,
    slug: typeof i.slug === 'string' ? i.slug : null,
    tmdb: Number(i.tmdb) || null,
    imdb: typeof i.imdb === 'string' && i.imdb ? i.imdb : null,
    tvdb: Number(i.tvdb) || null,
  }
}
function item(type: 'movie' | 'show', o: AnyRec | undefined) {
  return { type, ids: ids(o), title: String(o?.title ?? 'Untitled'), year: Number(o?.year) || null }
}
function mediaOf(row: AnyRec) {
  if (row.movie) return item('movie', row.movie as AnyRec)
  if (row.show) return item('show', row.show as AnyRec)
  return null
}

/** When each part last changed on Trakt; stored after a run, so anything but that object is an error. */
async function readLastActivities(token: Access): Promise<AnyRec> {
  const { data } = await get('/sync/last_activities', token)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw unreadableAnswer('Trakt')
  return data as AnyRec
}

async function snapshot(token: Access, username: string | null) {
  // Reads that may fail without failing the whole snapshot; each failure is a warning.
  const warnings: string[] = []
  const optional = <T,>(label: string, p: Promise<T[]>): Promise<T[]> => p.catch(e => {
    warnings.push(`${label} could not be read: ${e instanceof Error ? e.message : String(e)}`)
    return [] as T[]
  })
  // The lists whose missing rows would leave here: one that may not be whole is named, and holds its removals back.
  const short: HeldKind[] = []
  const mirrored = async (what: HeldKind, path: string, limit?: number) => {
    const list = await getList(path, token, limit)
    if (!list.whole) short.push(what)
    return list.rows
  }
  const [
    lastActivities, watchedMovies, watchedShows, wlMovies, wlShows,
    rMovies, rShows, favMovies, favShows, dropped, pbMovies, pbEpisodes,
  ] = await Promise.all([
    readLastActivities(token),
    // Since 03.07.2026 the watched endpoints are paginated (100 items without
    // a limit) and leave out seasons unless asked: extended=progress, which
    // caps a page at 100 (trakt/trakt-api discussion #775).
    mirrored('films', '/sync/watched/movies'),
    mirrored('shows', '/sync/watched/shows?extended=progress', 100),
    mirrored('filmWishes', '/sync/watchlist/movies/rank/asc'),
    mirrored('showWishes', '/sync/watchlist/shows/rank/asc'),
    mirrored('filmRatings', '/sync/ratings/movies'),
    mirrored('showRatings', '/sync/ratings/shows'),
    // Favorites and Continue watching are extras: a failure there must not
    // sink the whole read (Trakt answered 500 on /sync/favorites/movies/rank/asc).
    // The plain path is the one the sync already uses.
    optional('favorites', getAll('/sync/favorites/movies', token)),
    optional('favorites', getAll('/sync/favorites/shows', token)),
    getAll('/users/hidden/dropped?type=show', token, 100),
    // Playback is paged for everyone after 01.02.2027 (100 items without a
    // limit, 250 at most; trakt/trakt-api discussion #1116): read page by
    // page, like the ratings above.
    optional('Continue watching', getAll('/sync/playback/movies', token)),
    optional('Continue watching', getAll('/sync/playback/episodes', token)),
  ])

  return {
    fetchedAt: new Date().toISOString(),
    username,
    warnings: [...new Set(warnings)],
    short,
    lastActivities,
    watchedMovies: (watchedMovies ?? []).map(r => ({
      item: item('movie', r.movie as AnyRec),
      plays: Number(r.plays) || 1,
      lastWatchedAt: (r.last_watched_at as string) ?? null,
    })),
    watchedShows: (watchedShows ?? []).map(r => ({
      item: item('show', r.show as AnyRec),
      plays: Number(r.plays) || 0,
      lastWatchedAt: (r.last_watched_at as string) ?? null,
      resetAt: (r.reset_at as string) ?? null,
      // [season, episode, plays, lastWatchedAt] — tuples keep a long show small.
      episodes: ((r.seasons as AnyRec[]) ?? []).flatMap(s =>
        ((s.episodes as AnyRec[]) ?? []).map(e => [
          Number(s.number) || 0, Number(e.number) || 0, Number(e.plays) || 1, (e.last_watched_at as string) ?? null,
        ])),
    })),
    watchlist: [...wlMovies, ...wlShows].map(r => ({
      item: mediaOf(r), rank: Number(r.rank) || null, listedAt: (r.listed_at as string) ?? null,
    })).filter(r => r.item),
    ratings: [...(rMovies ?? []), ...(rShows ?? [])].map(r => ({
      item: mediaOf(r), rating: Number(r.rating) || null, ratedAt: (r.rated_at as string) ?? null,
    })).filter(r => r.item && r.rating),
    favorites: [...favMovies, ...favShows].map(r => ({ item: mediaOf(r), listedAt: (r.listed_at as string) ?? null })).filter(r => r.item),
    dropped: dropped.map(r => ({ item: mediaOf(r) })).filter(r => r.item),
    playback: [
      ...(pbMovies ?? []).map(r => ({ item: item('movie', r.movie as AnyRec), season: null, episode: null,
        progress: Number(r.progress) || 0, pausedAt: (r.paused_at as string) ?? null })),
      ...(pbEpisodes ?? []).map(r => {
        const ep = (r.episode ?? {}) as AnyRec
        return { item: item('show', r.show as AnyRec), season: Number(ep.season) || 0, episode: Number(ep.number) || 0,
          progress: Number(r.progress) || 0, pausedAt: (r.paused_at as string) ?? null }
      }),
    ],
  }
}

// <trakt-shared>
// GENERATED from src/features/media/trakt/ by scripts/sync-trakt-shared.mjs.
// Do not edit here — edit the source and re-run the script.
/* eslint-disable @typescript-eslint/no-unused-vars -- the function uses only part of these modules (linted in src/) */

// ── traktTypes.ts ──
// The shapes trakt-api's `snapshot` action returns (mirrors
// supabase/functions/trakt-api/index.ts) and the library slice the preview
// compares them with. Type-only, so scripts can load the pure modules.


interface TraktIds {
  trakt: number
  slug: string | null
  tmdb: number | null
  imdb: string | null
  tvdb: number | null
}

interface TraktItem {
  type: 'movie' | 'show'
  ids: TraktIds
  title: string
  year: number | null
}

/** [season, episode, plays, lastWatchedAt] */
type TraktEpisodeTuple = [number, number, number, string | null]

interface TraktSnapshot {
  /** Optional reads that failed (favorites, Continue watching); the rest is complete. */
  warnings?: string[]
  fetchedAt: string
  username: string | null
  lastActivities: unknown
  watchedMovies: { item: TraktItem; plays: number; lastWatchedAt: string | null }[]
  watchedShows: { item: TraktItem; plays: number; lastWatchedAt: string | null; resetAt: string | null; episodes: TraktEpisodeTuple[] }[]
  watchlist: { item: TraktItem; rank: number | null; listedAt: string | null }[]
  ratings: { item: TraktItem; rating: number; ratedAt: string | null }[]
  favorites: { item: TraktItem; listedAt: string | null }[]
  dropped: { item: TraktItem }[]
  playback: { item: TraktItem; season: number | null; episode: number | null; progress: number; pausedAt: string | null }[]
  /** The lists that did not hold as many rows as Trakt itself counts (24.12.2026): what they leave out is no removal. */
  short?: HeldKind[]
  /** The notes on movies and shows themselves (the `snapshot` action only; null = could not be read, see warnings). */
  notes?: TraktNote[] | null
}

/** One of Trakt's lists, as what is missing from it would leave here. */
type HeldKind = 'films' | 'shows' | 'filmWishes' | 'showWishes' | 'filmRatings' | 'showRatings' | 'watches'
/** Why it waits: Trakt listed nothing at all of it, its list stopped early, or it is more than a sync removes by itself. */
type HeldWhy = 'empty' | 'short' | 'many'
/** `ids`: what exactly would go, so a yes covers that and nothing else; `more`: others of that list did not fit, and wait
 *  too. They stay on the server (trakt_sync_state). */
interface Held { what: HeldKind; why: HeldWhy; count: number; ids?: string[]; more?: true }
/** What the owner answered Keep to, by list: it stays here in silence until Trakt lists it again or it is gone here. */
interface KeptIds { what: HeldKind; ids: string[] }

interface TraktStatus {
  connected: boolean
  username: string | null
  connectedAt: string | null
  lastSyncAt: string | null
  lastError?: string | null
  /** `lastError` is what an import left for the next one (it stopped early on purpose), not a failure. */
  importStopped?: boolean
  /** What the import left for the next one; null once an import has finished. */
  importLeft?: string | null
  /** Trakt no longer takes the stored sign-in: Connect again keeps the outbox (Disconnect would empty it). */
  needsReconnect?: boolean
  /** The last sync/import result (trakt_sync_state.last_result). */
  lastResult?: {
    kind: 'import' | 'sync'; at: string; drained?: { left: number; notFound: number }
    /** What a sync would remove here and waits for the owner's OK with: how many, and which lists they come from (24.12.2026). */
    heldBack?: number; held?: Held[]
    /** The mark of the question about them (null: nothing to answer). */
    question?: string | null
    /** How many things stay here that Trakt no longer has: the owner's Keep, or an import that could not send them. */
    keptHere?: number
    /** The lists that were not taken as whole: they stay as they are here, and no yes covers them. */
    short?: HeldKind[]
    /** Notes (migration 136): `warning` says why some stay in the app only (e.g. Trakt's note limit); `left` wait for the next sync. */
    notes?: { warning?: string | null; error?: string | null; left?: number } | null
    /** The Queue's sweep (207): Completed films it took out; a failure is in the last error. */
    queue?: { removed?: number; error?: string } | null
  } | null
  /** Changes made here, waiting to be sent to Trakt. */
  pending: number
  /** Of those, the ones Trakt did not take when they were tried: which titles, and why. */
  stuck?: string | null
  syncing?: boolean
  /** Trakt's whole history has been read since migration 149 (or the last connect): placeholders no longer wait for its dates. */
  historyLinked?: boolean
  /** TMDB's read token is set on the function (false = new titles and show states stop; the card says so). */
  tmdbToken?: boolean
  notConfigured?: boolean
}

// ── The app's side, reduced to what matching needs ──────────────────────────
/** `rewatchRound`: the round being watched again (migration 149); a rewatching title stays Watching. */
interface LocalMovie { tmdbId: number; title: string; year: number | null; status: string; repeatCount: number; rating: number | null; watchedAt?: string | null; watchlistRank?: number | null; note?: string | null; rewatchRound?: number | null; watches?: (string | null)[] }
interface LocalShow { tmdbId: number; title: string; year: number | null; status: string; rating: number | null; watchlistRank?: number | null; note?: string | null; rewatchRound?: number | null }
/** `watches`: each watch's own date (migration 149), oldest first, when known — the import sends those dates. */
interface LocalEpisode { tmdbId: number; season: number; episode: number; repeatCount: number; watchedAt?: string | null; watches?: (string | null)[] }
interface LocalLibrary { movies: LocalMovie[]; shows: LocalShow[]; episodes: LocalEpisode[]; notes?: LocalNote[] }

// ── traktDates.ts ──
// Trakt keeps a play logged with "unknown date" as the Unix epoch
// (01.01.1970). Pure and import-free (shared into trakt-api).
//
// Movies store an unknown date as NULL (status 'completed' is what says
// "watched"). Episodes keep the epoch: on user_tv_episodes a row with a
// watched_at IS what "watched" means, and NULL there means "not watched" to
// every reader (progress trigger, tallies, next episode, the AI).

const UNKNOWN_WATCHED_AT = '1970-01-01T00:00:00.000Z'

function isUnknownWatchedAt(iso: string | null | undefined): boolean {
  if (!iso) return false
  const t = Date.parse(iso)
  return Number.isFinite(t) && t < Date.UTC(1971, 0, 1)
}

/** A movie's watched date as stored here: NULL when Trakt doesn't know it. */
function movieWatchedAt(iso: string | null | undefined): string | null {
  return iso && !isUnknownWatchedAt(iso) ? iso : null
}

// ── traktNotes.ts ──
// Trakt notes ↔ personal_note (docs/trakt/REFERENCE.md §12 has the API facts).
// Pure and import-free (scripts/verify-trakt-notes.cjs), shared into the
// trakt-api edge function by scripts/sync-trakt-shared.mjs.
//
// One note per title: personal_note on a movie or show entry IS the Trakt
// note attached to that movie or show itself (POST /notes with a movie or
// show object). Notes Trakt attaches to a play, a rating, a collection item,
// a season, an episode or a person are never read or written here, and
// episode notes stay app-only.
//
// The sync is three-way: trakt_note_text keeps the note as both sides held it
// at the last sync (null = no note on either side then), so a sync can tell
// which side changed it. The side that changed wins; when both changed,
// Trakt wins (the owner's import rule) — except that a note edited on one
// side is never lost to a delete on the other: the edit is kept. A title
// whose note change is still waiting in the outbox (key note:<type>:<tmdb>)
// is left alone until it has gone out.
//
// A new note's text is stored as trakt_note_text BEFORE it goes out, with no
// note id yet (24.12.2026): when Trakt's answer is lost, the next comparison
// knows whose text it is. Trakt holding exactly that text took it, and it is
// this title's note (linked, or brought up to what is written here now, or
// deleted when the note is gone here). Trakt holding nothing never got it.
//
// Length: Trakt keeps notes up to 500 characters. A longer note goes to Trakt
// cut to its first 499 characters + "…" (never splitting an emoji); the app
// keeps the whole note, and the two count as the same note.

const TRAKT_NOTE_MAX = 500
/** Trakt answering no notes of a type while this many here are linked is read as an outage. */
const NOTE_OUTAGE_LINKED = 3

type TraktNoteType = 'movie' | 'show'

/** The outbox key of a title's note (its own key: a waiting note never holds back the title's mirror). */
const traktNoteKey = (type: TraktNoteType, tmdb: number) => `note:${type}:${tmdb}`

/** The note as Trakt holds it: trimmed, line breaks as \n, cut to 500 characters. null = no note. */
function noteForTrakt(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null
  const t = text.replace(/\r\n?/g, '\n').trim()
  if (!t) return null
  if (t.length <= TRAKT_NOTE_MAX) return t
  let cut = TRAKT_NOTE_MAX - 1
  // Never end on the first half of a surrogate pair (an emoji).
  const last = t.charCodeAt(cut - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut--
  return `${t.slice(0, cut).trimEnd()}…`
}

/** One note attached to a movie or show itself, read from Trakt. */
interface TraktNote {
  type: TraktNoteType
  tmdb: number
  id: number
  text: string
  updatedAt: string | null
}

const isNewerNote = (a: TraktNote, b: TraktNote) =>
  (a.updatedAt ?? '') > (b.updatedAt ?? '') || ((a.updatedAt ?? '') === (b.updatedAt ?? '') && a.id > b.id)

/**
 * The rows of GET /users/me/notes/{movies|shows} (API blueprint, "Get
 * notes"): {attached_to: {type}, type, movie|show: {ids}, note: {id, notes,
 * updated_at}}. Keeps the notes attached to the movie or show itself, one per
 * title (the newest). `unreadable` counts rows without that shape — the
 * caller then leaves every note alone instead of reading a broken answer as
 * "no notes".
 */
function parseTraktNotes(rows: unknown, type: TraktNoteType): { notes: TraktNote[]; unreadable: number } {
  const best = new Map<number, TraktNote>()
  let unreadable = 0
  for (const raw of Array.isArray(rows) ? rows : []) {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const attached = (r.attached_to && typeof r.attached_to === 'object' ? r.attached_to : null) as Record<string, unknown> | null
    const note = (r.note && typeof r.note === 'object' ? r.note : null) as Record<string, unknown> | null
    const id = Number(note?.id)
    if (!attached || typeof attached.type !== 'string' || typeof r.type !== 'string' || !note || !Number.isSafeInteger(id) || id <= 0) {
      unreadable++
      continue
    }
    // A note on a play, a rating or a collection item is not the title's own note.
    if (attached.type !== type || r.type !== type) continue
    const media = (r[type] && typeof r[type] === 'object' ? r[type] : null) as Record<string, unknown> | null
    const tmdb = Number((media?.ids as Record<string, unknown> | undefined)?.tmdb)
    // Without a TMDB id the title can't be found in the library.
    if (!Number.isSafeInteger(tmdb) || tmdb <= 0) continue
    const n: TraktNote = {
      type, tmdb, id,
      text: typeof note.notes === 'string' ? note.notes : '',
      updatedAt: typeof note.updated_at === 'string' ? note.updated_at : null,
    }
    const had = best.get(tmdb)
    if (!had || isNewerNote(n, had)) best.set(tmdb, n)
  }
  return { notes: [...best.values()], unreadable }
}

/** A library entry's note, as the sync sees it. */
interface LocalNote {
  type: TraktNoteType
  tmdb: number
  /** personal_note — the whole note, any length. */
  note: string | null
  /** trakt_note_id — the Trakt note it is linked to. */
  noteId: number | null
  /** trakt_note_text — the note as both sides held it at the last sync (null = no note on either side); without a
   *  note id, the text of a new note whose answer never came. */
  synced: string | null
}

/** A new note that was sent, and Trakt's answer never came. */
const isUnanswered = (n: { noteId: number | null; synced: string | null }) => n.noteId === null && noteForTrakt(n.synced) !== null

type NoteRef = { type: TraktNoteType; tmdb: number }

type NoteAction =
  /** Write Trakt's note here (text null: Trakt deleted it, so it is cleared here). */
  | NoteRef & { kind: 'pull'; id: number | null; text: string | null; conflict?: true }
  /** Both sides hold the same text: keep the link only. */
  | NoteRef & { kind: 'link'; id: number; text: string }
  /** Neither side holds a note any more: drop a stale link. */
  | NoteRef & { kind: 'unlink' }
  /** Send the note here to Trakt: update note `id`, or add a note when id is null. */
  | NoteRef & { kind: 'push'; id: number | null; text: string; conflict?: true }
  /** The note was cleared here: delete Trakt's note `id`. */
  | NoteRef & { kind: 'remove'; id: number }

interface NotePlan {
  actions: NoteAction[]
  /** Titles left alone: a note change is still waiting to go out. */
  kept: string[]
  /** Same text on both sides, already linked. */
  same: number
  /** Changed on both sides since the last sync. */
  conflicts: number
  /** Of those, notes typed here that Trakt's text replaces (kept in the audit log, Developer → Activity). */
  replaced: number
  /** Trakt notes on titles not in the library (left on Trakt; a note alone never adds a title). */
  notInLibrary: number
  /** Set when Trakt answered no notes of that type while several here are linked: nothing is planned. */
  outage: TraktNoteType | null
}

function buildNotePlan(trakt: TraktNote[], local: LocalNote[], pending: Set<string>, short: ReadonlySet<TraktNoteType> = new Set()): NotePlan {
  const plan: NotePlan = { actions: [], kept: [], same: 0, conflicts: 0, replaced: 0, notInLibrary: 0, outage: null }
  for (const type of ['movie', 'show'] as const) {
    const linked = local.filter(l => l.type === type && l.noteId !== null).length
    if (linked >= NOTE_OUTAGE_LINKED && !trakt.some(t => t.type === type)) { plan.outage = type; return plan }
  }
  const theirs = new Map(trakt.map(t => [traktNoteKey(t.type, t.tmdb), t]))
  const mine = new Set<string>()
  for (const l of local) {
    const key = traktNoteKey(l.type, l.tmdb)
    mine.add(key)
    if (pending.has(key)) { plan.kept.push(key); continue }
    const t = theirs.get(key) ?? null
    const ref: NoteRef = { type: l.type, tmdb: l.tmdb }
    const here = noteForTrakt(l.note)
    const there = t ? noteForTrakt(t.text) : null
    // Trakt's list stopped early: a note it lacks is not a note that is gone.
    if (there === null && short.has(l.type)) { plan.kept.push(key); continue }
    // An unanswered new note Trakt holds nothing of never arrived: there is no last sync to compare with.
    const base = there === null && isUnanswered(l) ? null : noteForTrakt(l.synced)

    if (here === there) {
      if (there === null) { if (l.noteId !== null || base !== null) plan.actions.push({ ...ref, kind: 'unlink' }) }
      else if (l.noteId !== t!.id || base !== there) plan.actions.push({ ...ref, kind: 'link', id: t!.id, text: there })
      else plan.same++
      continue
    }
    const changedHere = here !== base
    const changedThere = there !== base
    const conflict = changedHere && changedThere
    if (conflict) plan.conflicts++
    if (changedHere && (!changedThere || there === null)) {
      // Changed here only — or edited here while Trakt deleted it: the edit is kept.
      if (here === null) plan.actions.push({ ...ref, kind: 'remove', id: t!.id })
      else plan.actions.push({ ...ref, kind: 'push', id: t?.id ?? null, text: here, ...(conflict ? { conflict: true as const } : {}) })
    } else {
      // Changed on Trakt (or on both sides: Trakt wins).
      if (conflict && here !== null) plan.replaced++
      plan.actions.push({ ...ref, kind: 'pull', id: there === null ? null : t!.id, text: there, ...(conflict ? { conflict: true as const } : {}) })
    }
  }
  for (const key of theirs.keys()) if (!mine.has(key)) plan.notInLibrary++
  return plan
}

/** What the outbox drain does for one title: send this text (update note `id`, or add one), delete these notes. */
interface NoteDrainStep {
  send: { id: number | null; text: string } | null
  deletes: number[]
}

const validNoteId = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0

/**
 * The outbox drain, for one title's queued note changes (all at once): make
 * Trakt hold the note as it is here now. `local` = the entry now (null: it
 * left the library); `removedIds` = the Trakt note ids the queued removals
 * captured. A 404 on the update means the note is gone on Trakt: it is added
 * again (the caller's job).
 */
function noteDrainStep(local: { note: string | null; noteId: number | null; synced: string | null } | null, removedIds: number[]): NoteDrainStep {
  const ids = [...new Set([local?.noteId, ...removedIds].filter(validNoteId))]
  const text = local ? noteForTrakt(local.note) : null
  if (text === null) return { send: null, deletes: ids }
  // Reuse the linked note, else the newest one a queued removal captured (same title).
  const target = validNoteId(local?.noteId) ? local!.noteId! : ids.length ? ids[ids.length - 1] : null
  const deletes = ids.filter(x => x !== target)
  // Already on Trakt exactly like this: nothing to send.
  if (target !== null && target === local?.noteId && noteForTrakt(local.synced) === text) return { send: null, deletes }
  return { send: { id: target, text }, deletes }
}

// ── traktImportPlan.ts ──
// The import itself, as data (docs/features/media.md, Trakt phase 2): what each title
// becomes here, and what goes to Trakt so both sides hold the same record.
// Pure and import-free (scripts/verify-trakt-import-plan.cjs). Running it
// again after a successful import plans no pushes and no episode writes.
//
// The owner's rules:
//   · one title = one row, by TMDB id; Trakt wins wherever both sides know a fact
//   · a fact only the app knows is sent to Trakt, never dropped
//   · watched or watching beats wishlist — here AND on Trakt (a watched title
//     leaves the Trakt watchlist)
//   · plays = 1 + repeat_count
//   · a show with watched episodes is Completed once every aired episode is
//     watched, otherwise Watching (Paused and Dropped are kept)
//   · a movie with plays on Trakt is Completed (a Dropped movie stays Dropped)
//   · a movie half-watched on Trakt (Continue watching, no plays) comes in as
//     Watching; so does a show with only a paused episode and no entry here
//   · an item with a change still waiting in the outbox is left alone: the
//     outbox sends it, so neither side is written here (no doubled plays)
//   · a watched show whose seasons Trakt left out of the answer keeps its own
//     episodes here (never deleted, never re-sent, status kept)

interface ShowInfo { aired: number }

interface MovieWrite {
  tmdbId: number
  item: TraktItem | null
  status: string
  repeatCount: number
  watchedAt: string | null
  rating: number | null
  watchlistRank: number | null
}
interface ShowWrite {
  tmdbId: number
  item: TraktItem | null
  status: string
  rating: number | null
  watchlistRank: number | null
}
interface EpisodeWrite { tmdbId: number; season: number; episode: number; repeatCount: number; watchedAt: string }

interface PushPlan {
  history: { movies: { tmdb: number; watchedAt: string | null }[]; episodes: { tmdb: number; season: number; episode: number; watchedAt: string | null }[] }
  ratings: { movies: { tmdb: number; rating: number }[]; shows: { tmdb: number; rating: number }[] }
  watchlistAdd: { movies: { tmdb: number }[]; shows: { tmdb: number }[] }
  watchlistRemove: { movies: { tmdb: number }[]; shows: { tmdb: number }[] }
  /** Shows dropped here but not on Trakt → Trakt's hidden "dropped" section. */
  droppedAdd: { shows: { tmdb: number }[] }
}

const itemKey = {
  movie: (tmdb: number) => `movie:${tmdb}`,
  show: (tmdb: number) => `show:${tmdb}`,
  episode: (tmdb: number, season: number, episode: number) => `ep:${tmdb}:${season}:${episode}`,
}

const sameTime = (a: string | null | undefined, b: string | null | undefined) =>
  (a ? Date.parse(a) : null) === (b ? Date.parse(b) : null)

/** Titles half-watched on Trakt (Continue watching), by TMDB id. */
function playbackIds(snap: TraktSnapshot): { movies: Map<number, TraktItem>; shows: Map<number, TraktItem> } {
  const movies = new Map<number, TraktItem>()
  const shows = new Map<number, TraktItem>()
  for (const p of snap.playback ?? []) {
    const id = p.item.ids.tmdb
    if (!id || !(p.progress > 0)) continue
    if (p.item.type === 'movie') movies.set(id, p.item)
    else shows.set(id, p.item)
  }
  return { movies, shows }
}

interface ImportPlan {
  movies: MovieWrite[]
  shows: ShowWrite[]
  episodes: EpisodeWrite[]
  push: PushPlan
  /** Every Trakt item with a TMDB id, for filling the catalogue's trakt/imdb/tvdb ids. */
  ids: TraktItem[]
}

/** One history entry per play, a minute apart, so Trakt counts every play. */
function playEntries<B extends object>(base: B, at: string | null, count: number, fallback: string): (B & { watchedAt: string })[] {
  const start = new Date(at ?? fallback).getTime()
  return Array.from({ length: Math.max(1, count) }, (_, i) =>
    ({ ...base, watchedAt: count > 1 || !at ? new Date(start - i * 60_000).toISOString() : at }))
}

const playsOf = (repeatCount: number) => 1 + Math.max(0, repeatCount || 0)

const KEEP_MOVIE = new Set(['watching', 'dropped', 'upcoming'])
const IN_PROGRESS_SHOW = new Set(['watching', 'completed', 'paused'])

/** Shows whose TMDB details the plan needs to settle Completed vs Watching. */
function showsNeedingInfo(snap: TraktSnapshot, local: LocalLibrary): number[] {
  const ids = new Set<number>()
  for (const w of snap.watchedShows) if (w.item.ids.tmdb && w.episodes.length) ids.add(w.item.ids.tmdb)
  for (const e of local.episodes) ids.add(e.tmdbId)
  return [...ids]
}

function buildImportPlan(snap: TraktSnapshot, local: LocalLibrary, info: Map<number, ShowInfo>, pending: Set<string> = new Set()): ImportPlan {
  const push: PushPlan = {
    history: { movies: [], episodes: [] },
    ratings: { movies: [], shows: [] },
    watchlistAdd: { movies: [], shows: [] },
    watchlistRemove: { movies: [], shows: [] },
    droppedAdd: { shows: [] },
  }
  const ids = new Map<string, TraktItem>()
  const note = (i: TraktItem) => { if (i.ids.tmdb) ids.set(`${i.type}:${i.ids.tmdb}`, i) }

  const watchlist = new Map<string, { rank: number | null; item: TraktItem }>()
  for (const w of snap.watchlist) if (w.item.ids.tmdb) { watchlist.set(`${w.item.type}:${w.item.ids.tmdb}`, { rank: w.rank, item: w.item }); note(w.item) }
  const ratings = new Map<string, { rating: number; item: TraktItem }>()
  for (const r of snap.ratings) if (r.item.ids.tmdb) { ratings.set(`${r.item.type}:${r.item.ids.tmdb}`, { rating: r.rating, item: r.item }); note(r.item) }
  const dropped = new Set<number>()
  for (const d of snap.dropped) if (d.item.ids.tmdb) { dropped.add(d.item.ids.tmdb); note(d.item) }

  // ── Movies ─────────────────────────────────────────────────────────────────
  const pb = playbackIds(snap)
  for (const i of pb.movies.values()) note(i)
  for (const i of pb.shows.values()) note(i)
  const tWatched = new Map<number, TraktSnapshot['watchedMovies'][number]>()
  for (const w of snap.watchedMovies) if (w.item.ids.tmdb) { tWatched.set(w.item.ids.tmdb, w); note(w.item) }
  const lMovies = new Map(local.movies.map(m => [m.tmdbId, m]))
  const movieKeys = new Set<number>([...tWatched.keys(), ...lMovies.keys(), ...pb.movies.keys()])
  for (const [k, w] of watchlist) if (w.item.type === 'movie') movieKeys.add(Number(k.split(':')[1]))

  const movies: MovieWrite[] = []
  for (const id of movieKeys) {
    if (pending.has(itemKey.movie(id))) continue
    const t = tWatched.get(id)
    const l = lMovies.get(id)
    const wl = watchlist.get(`movie:${id}`)
    const r = ratings.get(`movie:${id}`)
    const watched = !!t || l?.status === 'completed'
    let status: string
    if (t) status = l?.status === 'dropped' ? 'dropped' : l && (l.rewatchRound ?? 0) >= 2 && l.status === 'watching' ? 'watching' : 'completed'
    else if (l?.status === 'completed') status = 'completed'
    else if (l && KEEP_MOVIE.has(l.status)) status = l.status
    else if (pb.movies.has(id)) status = 'watching'
    else if (wl || l?.status === 'wishlist') status = 'wishlist'
    else if (l) status = l.status
    else continue
    const listed = status === 'wishlist' || status === 'upcoming'
    const playCount = t ? t.plays : l ? playsOf(l.repeatCount) : 0
    const rating = r?.rating ?? l?.rating ?? null
    movies.push({
      tmdbId: id, item: t?.item ?? wl?.item ?? r?.item ?? pb.movies.get(id) ?? null, status,
      repeatCount: watched ? Math.max(0, playCount - 1) : 0,
      watchedAt: t ? movieWatchedAt(t.lastWatchedAt) : movieWatchedAt(l?.watchedAt),
      rating, watchlistRank: listed ? wl?.rank ?? null : null,
    })
    if (l?.status === 'completed' && !t) {
      push.history.movies.push(...(l.watches?.length
        // Every watch at its own date (migration 149); an unknown one as Trakt's unknown date.
        ? l.watches.map(at => ({ tmdb: id, watchedAt: at ?? '1970-01-01T00:00:00.000Z' }))
        : playEntries({ tmdb: id }, l.watchedAt ?? null, playsOf(l.repeatCount), snap.fetchedAt)))
    }
    if (l?.rating != null && !r) push.ratings.movies.push({ tmdb: id, rating: l.rating })
    if (listed && !wl) push.watchlistAdd.movies.push({ tmdb: id })
    if (wl && !listed) push.watchlistRemove.movies.push({ tmdb: id })
  }

  // ── Shows + episodes ───────────────────────────────────────────────────────
  const tShows = new Map<number, TraktSnapshot['watchedShows'][number]>()
  for (const w of snap.watchedShows) if (w.item.ids.tmdb) { tShows.set(w.item.ids.tmdb, w); note(w.item) }
  const lShows = new Map(local.shows.map(s => [s.tmdbId, s]))
  const lEps = new Map<number, Map<string, { repeatCount: number; watchedAt: string | null; watches?: (string | null)[] }>>()
  for (const e of local.episodes) {
    const m = lEps.get(e.tmdbId) ?? new Map()
    m.set(`${e.season}x${e.episode}`, { repeatCount: e.repeatCount, watchedAt: e.watchedAt ?? null, watches: e.watches })
    lEps.set(e.tmdbId, m)
  }
  const showKeys = new Set<number>([...tShows.keys(), ...lShows.keys(), ...lEps.keys(), ...dropped])
  for (const [k, w] of watchlist) if (w.item.type === 'show') showKeys.add(Number(k.split(':')[1]))
  for (const id of pb.shows.keys()) if (!lShows.has(id)) showKeys.add(id)

  const shows: ShowWrite[] = []
  const episodes: EpisodeWrite[] = []
  for (const id of showKeys) {
    const t = tShows.get(id)
    const l = lShows.get(id)
    const mine = lEps.get(id) ?? new Map()
    const wl = watchlist.get(`show:${id}`)
    const r = ratings.get(`show:${id}`)
    // Watched on Trakt but no seasons in the answer: Trakt's episodes are unknown.
    const epsUnknown = !!t && t.episodes.length === 0

    const union = new Set<string>(mine.keys())
    for (const [season, episode, plays, at] of t?.episodes ?? []) {
      const key = `${season}x${episode}`
      union.add(key)
      if (pending.has(itemKey.episode(id, season, episode))) continue
      const have = mine.get(key)
      if (!have || 1 + have.repeatCount !== plays || (at && !sameTime(at, have.watchedAt))) {
        episodes.push({ tmdbId: id, season, episode, repeatCount: Math.max(0, plays - 1), watchedAt: at ?? t?.lastWatchedAt ?? snap.fetchedAt })
      }
    }
    const theirs = new Set((t?.episodes ?? []).map(([s, e]) => `${s}x${e}`))
    if (!epsUnknown) {
      for (const [key, v] of mine) {
        if (theirs.has(key)) continue
        const [season, episode] = key.split('x').map(Number)
        if (pending.has(itemKey.episode(id, season, episode))) continue
        push.history.episodes.push(...(v.watches?.length
          // Every watch at its own date (migration 149); an unknown one as Trakt's unknown date.
          ? v.watches.map((at: string | null) => ({ tmdb: id, season, episode, watchedAt: at ?? '1970-01-01T00:00:00.000Z' }))
          : playEntries({ tmdb: id, season, episode }, v.watchedAt, playsOf(v.repeatCount), snap.fetchedAt)))
      }
    }
    if (pending.has(itemKey.show(id))) continue

    const isDropped = dropped.has(id) || l?.status === 'dropped'
    if (l?.status === 'dropped' && !dropped.has(id)) push.droppedAdd.shows.push({ tmdb: id })
    const regular = [...union].filter(k => !k.startsWith('0x')).length
    const aired = epsUnknown ? undefined : info.get(id)?.aired
    let status: string
    if (union.size || epsUnknown) {
      // Without TMDB's aired count nothing is known about "finished": keep the
      // status the show has (a Completed show must never drop to Watching).
      status = isDropped ? 'dropped'
        // Being watched again (migration 149): stays Watching/Paused.
        : l && (l.rewatchRound ?? 0) >= 2 && (l.status === 'watching' || l.status === 'paused') ? l.status
        : aired === undefined ? (l && IN_PROGRESS_SHOW.has(l.status) ? l.status : 'watching')
        : aired > 0 && regular >= aired ? 'completed'
        : l?.status === 'paused' ? 'paused' : 'watching'
    } else if (isDropped) status = 'dropped'
    else if (l && IN_PROGRESS_SHOW.has(l.status)) status = l.status
    else if (!l && pb.shows.has(id)) status = 'watching'
    else if (wl || l?.status === 'wishlist') status = 'wishlist'
    else if (l) status = l.status
    else continue

    shows.push({
      tmdbId: id, item: t?.item ?? wl?.item ?? r?.item ?? pb.shows.get(id) ?? null, status,
      rating: r?.rating ?? l?.rating ?? null,
      watchlistRank: status === 'wishlist' ? wl?.rank ?? null : null,
    })
    if (l?.rating != null && !r) push.ratings.shows.push({ tmdb: id, rating: l.rating })
    if (status === 'wishlist' && !wl) push.watchlistAdd.shows.push({ tmdb: id })
    if (wl && status !== 'wishlist') push.watchlistRemove.shows.push({ tmdb: id })
  }

  return { movies, shows, episodes, push, ids: [...ids.values()] }
}

/** Aired regular episodes from TMDB's show details (specials excluded). */
function airedEpisodes(details: {
  seasons?: { season_number: number; episode_count: number }[]
  last_episode_to_air?: { season_number: number; episode_number: number } | null
}): number {
  const last = details.last_episode_to_air
  if (!last) return 0
  let n = 0
  for (const s of details.seasons ?? []) {
    if (s.season_number <= 0) continue
    if (s.season_number < last.season_number) n += s.episode_count
    else if (s.season_number === last.season_number) n += last.episode_number
  }
  return n
}

function pushCount(p: PushPlan): number {
  return p.history.movies.length + p.history.episodes.length + p.ratings.movies.length + p.ratings.shows.length
    + p.watchlistAdd.movies.length + p.watchlistAdd.shows.length + p.watchlistRemove.movies.length + p.watchlistRemove.shows.length
    + p.droppedAdd.shows.length
}

// ── traktSyncPlan.ts ──
// The automatic sync, as data (docs/features/media.md, Trakt phase 3): Trakt → app.
// Pure and import-free (scripts/verify-trakt-sync-plan.cjs), shared into the
// trakt-api edge function by scripts/sync-trakt-shared.mjs.
//
// It runs AFTER the outbox has sent the app's own changes, so at this point
// Trakt holds everything the app did and is simply mirrored: a fact Trakt
// lost was removed on Trakt, and goes here too. Items with an outbox row
// still waiting (a failed send) are left alone until it goes through.
//
// App-only facts are never touched: a Paused or Dropped show, a Dropped or
// Upcoming movie, a Watching movie without plays, a show marked Watching or
// Completed without episode rows, a title being watched again (rewatch_round,
// migration 149: it stays Watching while Trakt has every episode watched),
// priority, plans. A movie with plays on
// Trakt is Completed (Dropped stays). A title half-watched on Trakt (Continue
// watching) with no entry here comes in as Watching. A watched show whose
// seasons Trakt left out keeps its own episodes. An entry is only ever
// deleted when every fact it holds belongs to Trakt and Trakt no longer has
// any of them — and never while it carries a note.

interface EpisodeRef { tmdbId: number; season: number; episode: number }

interface SyncPlan {
  /** Entries to create or change (only those that differ). */
  movies: MovieWrite[]
  shows: ShowWrite[]
  episodes: EpisodeWrite[]
  movieDeletes: number[]
  showDeletes: number[]
  episodeDeletes: EpisodeRef[]
  /** New catalogue titles (not yet in the library), for their trakt/imdb/tvdb ids. */
  ids: TraktItem[]
  /** Keys left alone: an unsent change is waiting, or a note keeps the entry. */
  kept: string[]
  /**
   * Show writes as they would be if this run's removals were held back: a
   * show's status counted without the episodes Trakt dropped (null = no write).
   */
  showsWithoutRemovals: Record<number, ShowWrite | null>
}

/** Shows whose episode set changes, so their Completed/Watching needs TMDB's aired count. */
function showsNeedingInfoForSync(snap: TraktSnapshot, local: LocalLibrary, pending: Set<string>): number[] {
  const mine = new Map<number, Set<string>>()
  for (const e of local.episodes) {
    const s = mine.get(e.tmdbId) ?? new Set<string>()
    s.add(`${e.season}x${e.episode}`)
    mine.set(e.tmdbId, s)
  }
  const out = new Set<number>()
  const seen = new Set<number>()
  for (const w of snap.watchedShows) {
    const id = w.item.ids.tmdb
    if (!id) continue
    seen.add(id)
    const have = mine.get(id) ?? new Set<string>()
    const theirs = new Set(w.episodes.map(([s, e]) => `${s}x${e}`))
    // No seasons in Trakt's answer: its episodes are unknown, nothing to settle.
    if (!theirs.size) continue
    const changed = theirs.size !== have.size || [...theirs].some(k => !have.has(k))
    if (changed && theirs.size) out.add(id)
  }
  // Every episode removed on Trakt but some kept by a pending change.
  for (const [id, keys] of mine) {
    if (seen.has(id)) continue
    if ([...keys].some(k => { const [s, e] = k.split('x').map(Number); return pending.has(itemKey.episode(id, s, e)) })) out.add(id)
  }
  return [...out]
}

/**
 * Trakt answering nothing at all of a kind while this many here are of it is read as an outage, not as "all removed"
 * (the notes' own number, NOTE_OUTAGE_LINKED): an empty list and a broken one look the same.
 */
const EMPTY_ANSWER_HERE = 3

/** The lists Trakt answered nothing of although several here come from them. A row without a TMDB id can match nothing here,
 *  so a list of only such rows is nothing too. */
function emptyKinds(snap: TraktSnapshot, local: LocalLibrary): Set<HeldKind> {
  const out = new Set<HeldKind>()
  const look = (what: HeldKind, theirs: number, here: number) => { if (theirs === 0 && here >= EMPTY_ANSWER_HERE) out.add(what) }
  const having = (rows: { status: string }[], status: string) => rows.filter(r => r.status === status).length
  const rated = (rows: { rating: number | null }[]) => rows.filter(r => r.rating != null).length
  const of = (rows: { item: TraktItem }[], type: 'movie' | 'show') => rows.filter(r => r.item.type === type && r.item.ids.tmdb).length
  look('films', of(snap.watchedMovies, 'movie'), having(local.movies, 'completed'))
  look('shows', of(snap.watchedShows, 'show'), new Set(local.episodes.map(e => e.tmdbId)).size)
  look('filmWishes', of(snap.watchlist, 'movie'), having(local.movies, 'wishlist'))
  look('showWishes', of(snap.watchlist, 'show'), having(local.shows, 'wishlist'))
  look('filmRatings', of(snap.ratings, 'movie'), rated(local.movies))
  look('showRatings', of(snap.ratings, 'show'), rated(local.shows))
  return out
}

/** A title being watched again (migration 149's rewatch_round) keeps its Watching/Paused. */
const isRewatching = (l: { status: string; rewatchRound?: number | null } | null | undefined) =>
  !!l && (l.rewatchRound ?? 0) >= 2 && (l.status === 'watching' || l.status === 'paused')

/** `keptEpisodes` (`<show>:<season>:<episode>`): the owner answered Keep to them, so they count as if Trakt still had them. */
function buildSyncPlan(snap: TraktSnapshot, local: LocalLibrary, info: Map<number, ShowInfo>, pending: Set<string>, keptEpisodes: ReadonlySet<string> = new Set()): SyncPlan {
  const plan: SyncPlan = { movies: [], shows: [], episodes: [], movieDeletes: [], showDeletes: [], episodeDeletes: [], ids: [], kept: [], showsWithoutRemovals: {} }
  const pb = playbackIds(snap)
  const newIds = new Map<string, TraktItem>()
  const noteNew = (i: TraktItem | null | undefined) => { if (i?.ids.tmdb) newIds.set(`${i.type}:${i.ids.tmdb}`, i) }

  const watchlist = new Map<string, { rank: number | null; item: TraktItem }>()
  for (const w of snap.watchlist) if (w.item.ids.tmdb) watchlist.set(`${w.item.type}:${w.item.ids.tmdb}`, { rank: w.rank, item: w.item })
  const ratings = new Map<string, { rating: number; item: TraktItem }>()
  for (const r of snap.ratings) if (r.item.ids.tmdb) ratings.set(`${r.item.type}:${r.item.ids.tmdb}`, { rating: r.rating, item: r.item })
  const dropped = new Map<number, TraktItem>()
  for (const d of snap.dropped) if (d.item.ids.tmdb) dropped.set(d.item.ids.tmdb, d.item)

  // ── Movies ─────────────────────────────────────────────────────────────────
  const tWatched = new Map<number, TraktSnapshot['watchedMovies'][number]>()
  for (const w of snap.watchedMovies) if (w.item.ids.tmdb) tWatched.set(w.item.ids.tmdb, w)
  const lMovies = new Map(local.movies.map(m => [m.tmdbId, m]))
  const movieKeys = new Set<number>([...tWatched.keys(), ...lMovies.keys(), ...pb.movies.keys()])
  for (const [k, w] of watchlist) if (w.item.type === 'movie') movieKeys.add(Number(k.split(':')[1]))

  for (const id of movieKeys) {
    const key = itemKey.movie(id)
    if (pending.has(key)) { plan.kept.push(key); continue }
    const t = tWatched.get(id)
    const l = lMovies.get(id)
    const wl = watchlist.get(`movie:${id}`)
    const rating = ratings.get(`movie:${id}`)?.rating ?? null

    let w: MovieWrite
    if (t) {
      // Plays on Trakt = watched = Completed; Dropped is app-only and stays, and
      // so does a rewatch under way (Watching, migration 149). The plays follow Trakt.
      const status = l?.status === 'dropped' ? 'dropped' : isRewatching(l) ? l!.status : 'completed'
      // An answer without the date takes no date away (an unknown one is the epoch, not nothing).
      const watchedAt = t.lastWatchedAt ? movieWatchedAt(t.lastWatchedAt) : l?.watchedAt ?? null
      w = { tmdbId: id, item: t.item, status, repeatCount: Math.max(0, t.plays - 1), watchedAt, rating, watchlistRank: null }
    } else if (l && (l.status === 'watching' || l.status === 'dropped')) {
      // App-only states (a Watching movie may be half-watched on Trakt): only the rating follows Trakt.
      w = { tmdbId: id, item: null, status: l.status, repeatCount: l.repeatCount, watchedAt: l.watchedAt ?? null, rating, watchlistRank: null }
    } else if (pb.movies.has(id)) {
      // Half-watched on Trakt (Continue watching), no plays: Watching.
      w = { tmdbId: id, item: pb.movies.get(id)!, status: 'watching', repeatCount: 0, watchedAt: null, rating, watchlistRank: null }
    } else if (wl) {
      w = { tmdbId: id, item: wl.item, status: l?.status === 'upcoming' ? 'upcoming' : 'wishlist', repeatCount: 0, watchedAt: null, rating, watchlistRank: wl.rank }
    } else if (l?.status === 'upcoming') {
      // Upcoming is the app's own state (Trakt may not know the title yet): kept.
      w = { tmdbId: id, item: null, status: 'upcoming', repeatCount: 0, watchedAt: null, rating, watchlistRank: l.watchlistRank ?? null }
    } else if (l) {
      // Completed or wishlisted here, and Trakt holds none of it any more.
      if (l.note) plan.kept.push(key)
      else plan.movieDeletes.push(id)
      continue
    } else continue

    if (!l) { plan.movies.push(w); noteNew(w.item); continue }
    const differs = w.status !== l.status || w.rating !== (l.rating ?? null)
      || (!!t && (w.repeatCount !== l.repeatCount || !sameTime(w.watchedAt, l.watchedAt)))
      || (l.watchlistRank !== undefined && w.watchlistRank !== (l.watchlistRank ?? null))
    if (differs) {
      // Leaving Completed clears the play record along with it.
      if (!t && l.status === 'completed') { w.repeatCount = 0; w.watchedAt = null }
      plan.movies.push(w)
    }
  }

  // ── Shows + episodes ───────────────────────────────────────────────────────
  const tShows = new Map<number, TraktSnapshot['watchedShows'][number]>()
  for (const w of snap.watchedShows) if (w.item.ids.tmdb) tShows.set(w.item.ids.tmdb, w)
  const lShows = new Map(local.shows.map(s => [s.tmdbId, s]))
  const lEps = new Map<number, Map<string, { repeatCount: number; watchedAt: string | null }>>()
  for (const e of local.episodes) {
    const m = lEps.get(e.tmdbId) ?? new Map<string, { repeatCount: number; watchedAt: string | null }>()
    m.set(`${e.season}x${e.episode}`, { repeatCount: e.repeatCount, watchedAt: e.watchedAt ?? null })
    lEps.set(e.tmdbId, m)
  }
  const showKeys = new Set<number>([...tShows.keys(), ...lShows.keys(), ...lEps.keys(), ...dropped.keys()])
  for (const [k, w] of watchlist) if (w.item.type === 'show') showKeys.add(Number(k.split(':')[1]))
  for (const id of pb.shows.keys()) if (!lShows.has(id)) showKeys.add(id)

  for (const id of showKeys) {
    const t = tShows.get(id)
    const l = lShows.get(id)
    const mine = lEps.get(id) ?? new Map<string, { repeatCount: number; watchedAt: string | null }>()
    const wl = watchlist.get(`show:${id}`)
    const rating = ratings.get(`show:${id}`)?.rating ?? null
    const showKey = itemKey.show(id)
    const showPending = pending.has(showKey)
    // Watched on Trakt but no seasons in the answer: its episodes are unknown,
    // so every local episode stays and the status is not recounted.
    const epsUnknown = !!t && t.episodes.length === 0

    // Episodes: Trakt's set, except those with a change still waiting to go out.
    const finalEps = new Set<string>()
    const removed = new Set<string>()
    const epWrites: EpisodeWrite[] = []
    const theirs = new Set<string>()
    for (const [season, episode, plays, at] of t?.episodes ?? []) {
      const k = `${season}x${episode}`
      theirs.add(k)
      const ek = itemKey.episode(id, season, episode)
      if (pending.has(ek)) { plan.kept.push(ek); if (mine.has(k)) finalEps.add(k); continue }
      finalEps.add(k)
      const have = mine.get(k)
      const repeatCount = Math.max(0, plays - 1)
      if (!have || have.repeatCount !== repeatCount || (at && !sameTime(at, have.watchedAt))) {
        epWrites.push({ tmdbId: id, season, episode, repeatCount, watchedAt: at ?? t?.lastWatchedAt ?? snap.fetchedAt })
      }
    }
    for (const k of mine.keys()) {
      if (theirs.has(k)) continue
      if (epsUnknown) { finalEps.add(k); continue }
      const [season, episode] = k.split('x').map(Number)
      const ek = itemKey.episode(id, season, episode)
      if (pending.has(ek)) { plan.kept.push(ek); finalEps.add(k); continue }
      if (keptEpisodes.has(`${id}:${season}:${episode}`)) { finalEps.add(k); continue }
      plan.episodeDeletes.push({ tmdbId: id, season, episode })
      removed.add(k)
    }

    if (showPending) {
      plan.kept.push(showKey)
      // Episodes need an entry to hang on; a pending show without one waits.
      if (l) plan.episodes.push(...epWrites)
      continue
    }

    const isDropped = dropped.has(id) || l?.status === 'dropped'
    const aired = epsUnknown ? undefined : info.get(id)?.aired
    const statusFor = (eps: Set<string>): string | null => {
      const regular = [...eps].filter(k => !k.startsWith('0x')).length
      if (eps.size || epsUnknown) {
        if (isDropped) return 'dropped'
        // Watching it again: every episode is watched, yet it stays Watching
        // until the round is through (the database finishes it, migration 149).
        if (isRewatching(l)) return l!.status
        if (aired !== undefined) return aired > 0 && regular >= aired ? 'completed' : l?.status === 'paused' ? 'paused' : 'watching'
        return l && IN_PROGRESS_SHOW.has(l.status) ? l.status : 'watching'
      }
      if (isDropped) return 'dropped'
      if (l && IN_PROGRESS_SHOW.has(l.status)) return l.status
      if (!l && pb.shows.has(id)) return 'watching'
      if (wl) return 'wishlist'
      return null
    }
    const writeFor = (status: string): ShowWrite | null => {
      const w: ShowWrite = {
        tmdbId: id, item: t?.item ?? wl?.item ?? dropped.get(id) ?? pb.shows.get(id) ?? null, status, rating,
        watchlistRank: status === 'wishlist' ? wl?.rank ?? null : null,
      }
      if (!l) return w
      return w.status !== l.status || w.rating !== (l.rating ?? null)
        || (l.watchlistRank !== undefined && w.watchlistRank !== (l.watchlistRank ?? null)) ? w : null
    }

    const status = statusFor(finalEps)
    if (status === null && !l) continue
    if (status === null) {
      // Wishlisted here, and Trakt holds none of it any more.
      if (l!.note) plan.kept.push(showKey)
      else plan.showDeletes.push(id)
      continue
    }

    const w = writeFor(status)
    if (w) { plan.shows.push(w); if (!l) noteNew(w.item) }
    if (removed.size && l) {
      // If these removals wait for a confirm, the status must not move yet.
      const held = statusFor(new Set([...finalEps, ...removed]))
      plan.showsWithoutRemovals[id] = held ? writeFor(held) : null
    }
    plan.episodes.push(...epWrites)
  }

  plan.ids = [...newIds.values()]
  return plan
}

/** A completed film that would go back to the watch list or to Watching: its date and its play count go with that. */
const leavesCompleted = (w: MovieWrite, l: LocalMovie) => l.status === 'completed' && w.status !== 'completed' && w.status !== 'dropped'
const losesRating = (w: { rating: number | null }, l: { rating: number | null }) => w.rating === null && l.rating != null

/** What a plan takes away here, by the list of Trakt's it was missing from, then by title: the ids of what goes (a title's
 *  TMDB id; an episode as `<show>:<season>:<episode>`). */
type Losses = Map<HeldKind, Map<string, string[]>>
function lossesOf(p: SyncPlan, local: LocalLibrary): Losses {
  const out: Losses = new Map()
  const lose = (what: HeldKind, title: number, id = String(title)) => {
    const titles = out.get(what) ?? new Map<string, string[]>()
    titles.set(String(title), [...(titles.get(String(title)) ?? []), id])
    out.set(what, titles)
  }
  const films = new Map(local.movies.map(m => [m.tmdbId, m]))
  const shows = new Map(local.shows.map(x => [x.tmdbId, x]))
  const watched = new Set(local.episodes.map(e => e.tmdbId))
  for (const id of p.movieDeletes) lose(filmList(films.get(id)), id)
  for (const id of p.showDeletes) lose(watched.has(id) ? 'shows' : 'showWishes', id)
  for (const e of p.episodeDeletes) lose('shows', e.tmdbId, `${e.tmdbId}:${e.season}:${e.episode}`)
  for (const w of p.movies) {
    const l = films.get(w.tmdbId)
    if (l && leavesCompleted(w, l)) lose('films', w.tmdbId)
    if (l && losesRating(w, l)) lose('filmRatings', w.tmdbId)
  }
  for (const w of p.shows) { const l = shows.get(w.tmdbId); if (l && losesRating(w, l)) lose('showRatings', w.tmdbId) }
  return out
}
const filmList = (l: LocalMovie | undefined): HeldKind => (l?.status === 'completed' ? 'films' : 'filmWishes')

/**
 * The plan without what it would take away from these titles of these lists; everything else in it stays. A show whose
 * status was counted without the removed episodes gets the status it has with them (usually: no change at all), so a
 * held-back removal never moves a show's status.
 */
function withoutLosses(p: SyncPlan, local: LocalLibrary, held: ReadonlyMap<HeldKind, ReadonlySet<string>>): SyncPlan {
  const films = new Map(local.movies.map(m => [m.tmdbId, m]))
  const lShows = new Map(local.shows.map(x => [x.tmdbId, x]))
  const watched = new Set(local.episodes.map(e => e.tmdbId))
  const waits = (what: HeldKind, title: number) => held.get(what)?.has(String(title)) === true
  const rankOf = (l: LocalMovie | LocalShow) => l.watchlistRank ?? null
  const movies = p.movies.flatMap(w => {
    const l = films.get(w.tmdbId)
    if (!l) return [w]
    let out = w
    if (waits('films', w.tmdbId) && leavesCompleted(w, l)) out = { ...out, status: l.status, repeatCount: l.repeatCount, watchedAt: l.watchedAt ?? null, watchlistRank: rankOf(l) }
    if (waits('filmRatings', w.tmdbId) && losesRating(w, l)) out = { ...out, rating: l.rating }
    const same = out.status === l.status && out.rating === (l.rating ?? null) && out.repeatCount === l.repeatCount && sameTime(out.watchedAt, l.watchedAt) && out.watchlistRank === rankOf(l)
    return out !== w && same ? [] : [out]
  })
  const kept = Object.entries(p.showsWithoutRemovals).filter(([id]) => waits('shows', Number(id)))
  const shows = [...p.shows.filter(w => !kept.some(([id]) => Number(id) === w.tmdbId)), ...kept.flatMap(([, w]) => w ?? [])].flatMap(w => {
    const l = lShows.get(w.tmdbId)
    if (!l || !waits('showRatings', w.tmdbId) || !losesRating(w, l)) return [w]
    return w.status === l.status && w.watchlistRank === rankOf(l) ? [] : [{ ...w, rating: l.rating }]
  })
  return {
    ...p, movies, shows,
    movieDeletes: p.movieDeletes.filter(id => !waits(filmList(films.get(id)), id)),
    showDeletes: p.showDeletes.filter(id => !waits(watched.has(id) ? 'shows' : 'showWishes', id)),
    episodeDeletes: p.episodeDeletes.filter(e => !waits('shows', e.tmdbId)),
  }
}

/** The most of one list a question names, and the most of one list that is remembered as kept: the ids are stored with the
 *  run's result. What does not fit is never taken away for it: it waits without a name (`more`), or is asked about again. */
const HELD_IDS_MAX = 2000
/** Stands for "every id of this list" in a set of ids: the question could not name them all. */
const ANY = '*'
type IdsByList = ReadonlyMap<HeldKind, ReadonlySet<string>>

/** One list's part of the question: whole titles, as many as fit. */
function heldOf(what: HeldKind, why: Held['why'], titles: Iterable<string[]>): Held {
  const ids: string[] = []
  let more = false
  for (const t of titles) {
    if (more || (ids.length && ids.length + t.length > HELD_IDS_MAX)) more = true
    else ids.push(...t)
  }
  return { what, why, count: ids.length, ids, ...(more ? { more } : {}) }
}
const heldTotal = (held: readonly Held[]) => held.reduce((n, h) => n + h.count, 0)
/** What the owner was asked about, list by list: all a yes to that question can cover, and what no later run may take by
 *  itself. Never a list that only stopped early. */
function askedAbout(held: readonly Held[] | null | undefined): Map<HeldKind, Set<string>> {
  const out = new Map<HeldKind, Set<string>>()
  for (const h of Array.isArray(held) ? held as Held[] : []) if (h.why !== 'short' && Array.isArray(h.ids)) out.set(h.what, new Set([...(out.get(h.what) ?? []), ...h.ids, ...(h.more ? [ANY] : [])]))
  return out
}
const keptIds = (kept: readonly KeptIds[] | null | undefined): Map<HeldKind, Set<string>> =>
  new Map((Array.isArray(kept) ? kept as KeptIds[] : []).map(k => [k.what, new Set(k.ids)]))
/** Whether the owner was asked about this id already, by name or among the ones that did not fit. */
const wasAsked = (asked: ReadonlySet<string> | undefined, id: string) => asked !== undefined && (asked.has(id) || asked.has(ANY))

/** Keep: what the question names moves to what is kept. A list that is full keeps asking about the rest; one that only
 *  stopped early was no question. */
function keepHeld(held: readonly Held[], kept: readonly KeptIds[]): { held: Held[]; kept: KeptIds[] } {
  const ids = new Map([...keptIds(kept)].map(([what, set]) => [what, [...set]]))
  const rest: Held[] = []
  for (const h of held) {
    if (h.why === 'short') { rest.push(h); continue }
    const have = ids.get(h.what) ?? []
    const left = (h.ids ?? []).slice(Math.max(0, HELD_IDS_MAX - have.length))
    ids.set(h.what, [...have, ...(h.ids ?? []).slice(0, Math.max(0, HELD_IDS_MAX - have.length))])
    if (left.length || h.more) rest.push({ ...h, count: left.length, ids: left })
  }
  return { held: rest, kept: [...ids].map(([what, x]) => ({ what, ids: x })) }
}
/** The most a sync takes away by itself, of `here` titles and episodes. */
const removalLimit = (here: number) => Math.max(10, Math.floor(here * 0.1))

/**
 * Whether an id the owner was asked about, or answered Keep to, still stands: it is here, and Trakt does not list it. Only
 * that ends a question or a Keep — not a title that is left alone in one run (a change of its own on its way to Trakt).
 */
function standing(snap: TraktSnapshot, local: LocalLibrary): (what: HeldKind, id: string) => boolean {
  const listed = (rows: { item: TraktItem }[], type: 'movie' | 'show') => rows.filter(r => r.item.type === type && r.item.ids.tmdb).map(r => String(r.item.ids.tmdb))
  const mine = (rows: { tmdbId: number }[]) => rows.map(r => String(r.tmdbId))
  const status = (rows: (LocalMovie | LocalShow)[], is: string) => mine(rows.filter(r => r.status === is))
  const lists: Partial<Record<HeldKind, { theirs: string[]; here: string[] }>> = {
    films: { theirs: listed(snap.watchedMovies, 'movie'), here: status(local.movies, 'completed') },
    filmWishes: { theirs: listed(snap.watchlist, 'movie'), here: status(local.movies, 'wishlist') },
    showWishes: { theirs: listed(snap.watchlist, 'show'), here: status(local.shows, 'wishlist') },
    filmRatings: { theirs: listed(snap.ratings, 'movie'), here: mine(local.movies.filter(m => m.rating != null)) },
    showRatings: { theirs: listed(snap.ratings, 'show'), here: mine(local.shows.filter(x => x.rating != null)) },
    shows: {
      theirs: [...listed(snap.watchedShows, 'show'), ...snap.watchedShows.flatMap(x => x.episodes.map(([season, episode]) => `${x.item.ids.tmdb}:${season}:${episode}`))],
      here: [...mine(local.shows), ...local.episodes.map(e => `${e.tmdbId}:${e.season}:${e.episode}`)],
    },
  }
  const sets = new Map(Object.entries(lists).map(([what, x]) => [what, { theirs: new Set(x.theirs), here: new Set(x.here) }]))
  return (what, id) => { const x = sets.get(what); return !!x && x.here.has(id) && !x.theirs.has(id) }
}

/**
 * What of a plan runs now, what waits for the owner's OK (`held`, by list) and what stays by the owner's word (`kept`). A
 * sync never takes a big part of the library away by itself, and never anything read from an answer that may not be whole:
 *   · `short`: its list did not hold as many rows as Trakt itself counts;
 *   · `empty`: Trakt listed nothing at all of a kind several here are of (an outage answers the same);
 *   · `many`: the rest is together more than max(10, 10 %) of the library, or with what waits of its own list already.
 * One list held back holds back nothing of another. What the owner knows of from before, by id:
 *   · `approved`, the yes: it goes when it is still missing from a list that came whole, a title only when all it would
 *     lose was asked about;
 *   · `asked`, the last question: it waits, however few are left of it and however full the list is by now, until a yes
 *     names it, Trakt lists it again, or it is gone here;
 *   · `kept`, the Keep: the same, but in silence — outside the limit, the count and the question.
 */
function holdBack(p: SyncPlan, local: LocalLibrary, snap: TraktSnapshot, known: { approved?: IdsByList; asked?: IdsByList; kept?: IdsByList } = {}): { plan: SyncPlan; held: Held[]; kept: KeptIds[] } {
  const empty = emptyKinds(snap, local)
  const stands = standing(snap, local)
  const quiet: Losses = new Map(), waits: Losses = new Map(), cut: Losses = new Map(), open: Losses = new Map()
  const put = (to: Losses, what: HeldKind, title: string, ids: string[]) => to.set(what, (to.get(what) ?? new Map<string, string[]>()).set(title, [...(to.get(what)?.get(title) ?? []), ...ids]))
  const count = (l: Losses, what?: HeldKind) => [...l].filter(([k]) => what === undefined || k === what).flatMap(([, t]) => [...t.values()]).flat().length
  const lost = new Set<string>()
  for (const [what, titles] of lossesOf(p, local)) {
    const short = snap.short?.includes(what) === true
    const all = (ids: string[], set: ReadonlySet<string> | undefined) => ids.every(id => set?.has(id))
    for (const [title, ids] of titles) {
      for (const id of ids) lost.add(`${what}|${id}`)
      if (all(ids, known.kept?.get(what))) put(quiet, what, title, ids)
      else if (!short && all(ids, known.approved?.get(what))) continue
      else if (ids.some(id => wasAsked(known.asked?.get(what), id))) put(waits, what, title, ids)
      else put(short ? cut : empty.has(what) ? waits : open, what, title, ids)
    }
  }
  // Asked about, and not among this run's losses: the title is left alone for now, the question stands.
  for (const [what, ids] of known.asked ?? []) for (const id of ids) if (!lost.has(`${what}|${id}`) && stands(what, id)) put(waits, what, id.split(':')[0], [id])
  const limit = removalLimit(local.movies.length + local.shows.length + local.episodes.length)
  const all = count(open) > limit
  for (const [what, titles] of open) if (all || count(open, what) + count(waits, what) > limit) for (const [title, ids] of titles) put(waits, what, title, ids)
  const stay = new Map<HeldKind, Set<string>>()
  for (const l of [quiet, waits, cut]) for (const [what, titles] of l) stay.set(what, new Set([...(stay.get(what) ?? []), ...titles.keys()]))
  return {
    plan: stay.size ? withoutLosses(p, local, stay) : p,
    held: [
      ...[...waits].map(([what, titles]) => heldOf(what, empty.has(what) ? 'empty' : 'many', titles.values())),
      ...[...cut].map(([what, titles]) => heldOf(what, 'short', titles.values())),
    ],
    kept: [...known.kept ?? []].map(([what, ids]) => ({ what, ids: [...ids].filter(id => stands(what, id)) })).filter(k => k.ids.length > 0),
  }
}

/**
 * Whether Trakt changed since the last run (GET /sync/last_activities), and
 * whether any of its `reset_at` stamps moved — a watched-progress reset on
 * Trakt is read as needing a full mirror (every show's status re-checked).
 */
function lastActivitiesChange(prev: unknown, next: unknown): { changed: boolean; reset: boolean } {
  const resets = (o: unknown, path = '', out = new Map<string, string>()) => {
    if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
        if (k.endsWith('reset_at') && (typeof v === 'string' || v === null)) out.set(`${path}.${k}`, String(v))
        else resets(v, `${path}.${k}`, out)
      }
    }
    return out
  }
  const a = resets(prev)
  const b = resets(next)
  const reset = [...b].some(([k, v]) => v !== 'null' && a.get(k) !== v)
  const all = (o: unknown) => (o && typeof o === 'object' ? (o as Record<string, unknown>).all : undefined)
  const changed = reset || !all(prev) || !all(next) || all(prev) !== all(next)
  return { changed, reset }
}

// ── traktWatchPlan.ts ──
// Every watch keeps its own date (migration 149, docs/features/media.md):
// Trakt's per-play history (GET /sync/history, one row per play with its own
// id) ⇄ media_watches (one row per watch here). Pure and import-free
// (scripts/verify-trakt-watch-plan.cjs), shared into the trakt-api edge
// function by scripts/sync-trakt-shared.mjs.
//
// A watch's time is a whole minute, as Trakt keeps it: since 01.03.2026 Trakt
// sets the seconds of every watched_at to zero, stored and newly sent
// (docs/integrations/trakt.md), and migration 241 stores a watch here the same
// way. So two times in the same minute are the same time everywhere below; a
// watch written before 241 may still carry seconds, and is matched by its
// minute like any other.
//
// Trakt → app: an item Trakt's watched summary lists is matched play by play
// — a watch linked to a Trakt play (trakt_history_id) keeps it; the rest pair
// up by the same time (to the minute), then in date order (Trakt's date
// wins); extra plays are added, extra watches removed. Placeholders (source
// 'backfill': the one kept date, copied once per play) are simply replaced
// and become 'trakt'; a watch added in the app stays 'app' (a rewatch round
// counts it by when it was added). Items with a change waiting in the outbox,
// and items Trakt's summary no longer lists (the summary plan removes those,
// with its held-back guard), are left alone — except an item whose only
// waiting change is a single-play remove waiting for the ids: its watches are
// linked by id and same minute (no date moved, nothing added or removed), so
// that remove can be told. An item whose history came back empty is left alone.
//
// App → Trakt: a removed watch removes ONE play, and never a guessed one
// (playToRemove): by its Trakt id, or a play in that same minute when Trakt
// has more plays there than the watches left here account for. None there at
// all: it is gone already. Otherwise the remove waits until a pull has linked
// the title's watches to their plays.

type WatchSource = 'app' | 'trakt' | 'backfill'
interface LocalWatch { id: string; watchedAt: string | null; historyId: number | null; source: WatchSource; createdAt?: string | null }
/** One play on Trakt: its history id and when (the epoch = unknown date). */
interface TraktPlay { historyId: number; watchedAt: string }
interface KeyedPlay extends TraktPlay { key: string; kind: 'movie' | 'episode'; tmdbId: number; season?: number; episode?: number }

interface WatchUpdate { id: string; watchedAt: string | null; historyId: number; source: WatchSource }
interface WatchInsert { key: string; watchedAt: string | null; historyId: number }
/** `held`: the watches a history that may not be whole would have removed. */
interface ItemMatch { updates: WatchUpdate[]; inserts: { watchedAt: string | null; historyId: number }[]; removes: string[]; held?: string[] }
interface WatchPlan {
  updates: WatchUpdate[]
  inserts: WatchInsert[]
  removes: string[]
  /** Items whose history came back without plays (left alone this run). */
  skipped: string[]
  /** The watches a history that may not be whole would have removed: they stay until the owner says so. */
  held: string[]
}

const watchKey = {
  movie: (tmdb: number) => `movie:${tmdb}`,
  episode: (tmdb: number, season: number, episode: number) => `ep:${tmdb}:${season}:${episode}`,
}

const UNKNOWN = -1
const MINUTE_MS = 60_000
/** A time as its whole minute (Trakt's precision); every unknown date (NULL, the epoch) is the same. */
function minuteOf(iso: string | null | undefined): number {
  if (!iso || isUnknownWatchedAt(iso)) return UNKNOWN
  const t = Date.parse(iso)
  return Number.isFinite(t) ? Math.floor(t / MINUTE_MS) : UNKNOWN
}
/** Two times in the same minute are the same time: Trakt keeps no seconds, so seconds never tell two plays apart. */
const sameMinute = (a: string | null | undefined, b: string | null | undefined) => minuteOf(a) === minuteOf(b)

/** How a Trakt play's date is stored here: at its whole minute; a movie's unknown date is NULL, an episode's the epoch. */
function storedWatchedAt(kind: 'movie' | 'episode', iso: string): string | null {
  if (isUnknownWatchedAt(iso)) return kind === 'movie' ? null : '1970-01-01T00:00:00.000Z'
  return new Date(Math.floor(Date.parse(iso) / MINUTE_MS) * MINUTE_MS).toISOString()
}

const isRec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/**
 * GET /sync/history rows → plays keyed like the outbox (movie:<tmdb>,
 * ep:<show tmdb>:<season>:<episode>). Row shape (API blueprint "Get watched
 * history" and trakt-api's contract): {id (64-bit), watched_at, action, type:
 * 'movie' | 'episode', movie | episode {season, number} + show}. A row
 * without a TMDB id, a valid id or date is counted, never guessed.
 */
function parseHistory(rows: unknown): { plays: KeyedPlay[]; unreadable: number } {
  const plays: KeyedPlay[] = []
  let unreadable = 0
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!isRec(r)) { unreadable++; continue }
    const id = r.id
    const at = r.watched_at
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) { unreadable++; continue }
    const tmdbOf = (o: unknown) => (isRec(o) && isRec(o.ids) ? Number(o.ids.tmdb) || 0 : 0)
    if (r.type === 'movie') {
      const tmdb = tmdbOf(r.movie)
      if (!tmdb) { unreadable++; continue }
      plays.push({ key: watchKey.movie(tmdb), kind: 'movie', tmdbId: tmdb, historyId: id, watchedAt: at })
    } else if (r.type === 'episode') {
      const tmdb = tmdbOf(r.show)
      const ep = isRec(r.episode) ? r.episode : null
      const season = Number(ep?.season)
      const episode = Number(ep?.number)
      if (!tmdb || !Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 0) { unreadable++; continue }
      plays.push({ key: watchKey.episode(tmdb, season, episode), kind: 'episode', tmdbId: tmdb, season, episode, historyId: id, watchedAt: at })
    } else unreadable++
  }
  return { plays, unreadable }
}

/** Plays per item key. */
function playsByKey(plays: KeyedPlay[]): Map<string, TraktPlay[]> {
  const out = new Map<string, TraktPlay[]>()
  for (const p of plays) {
    const list = out.get(p.key) ?? []
    if (!list.some(x => x.historyId === p.historyId)) list.push({ historyId: p.historyId, watchedAt: p.watchedAt })
    out.set(p.key, list)
  }
  return out
}

/** Date order, to the minute (the sort is stable: watches or plays in one minute keep the order they came in). */
const byMinute = (a: { watchedAt: string | null }, b: { watchedAt: string | null }) => minuteOf(a.watchedAt) - minuteOf(b.watchedAt)
const SOURCE_RANK: Record<WatchSource, number> = { app: 0, backfill: 1, trakt: 2 }

/**
 * One item: the watches here made to match Trakt's plays of it. `linkOnly`:
 * only link watches to plays by id and same minute — no date moves, nothing
 * added or removed (an item whose single-play remove waits for the ids).
 * `short`: the history may lack plays, so no date moves by the order of the
 * list and nothing is removed (`held` names what would have been); its plays
 * are added only when every watch here has its own.
 */
function matchItem(kind: 'movie' | 'episode', local: LocalWatch[], plays: TraktPlay[], opts: { linkOnly?: boolean; short?: boolean } = {}): ItemMatch {
  const updates: WatchUpdate[] = []
  const inserts: ItemMatch['inserts'] = []
  const removes: string[] = []
  const byId = new Map(plays.map(p => [p.historyId, p]))
  const used = new Set<number>()
  const pool: LocalWatch[] = []
  const link = (w: LocalWatch, p: TraktPlay) => {
    used.add(p.historyId)
    const at = opts.linkOnly ? w.watchedAt : storedWatchedAt(kind, p.watchedAt)
    // A placeholder becomes Trakt's play; a watch added here stays the app's.
    const source: WatchSource = w.source === 'backfill' ? 'trakt' : w.source
    if (w.historyId !== p.historyId || source !== w.source || !sameMinute(w.watchedAt, at) || (w.watchedAt === null) !== (at === null)) {
      updates.push({ id: w.id, watchedAt: at, historyId: p.historyId, source })
    }
  }

  // 1. A watch already linked to a play Trakt still has keeps it.
  for (const w of local) {
    const p = w.historyId != null ? byId.get(w.historyId) : undefined
    if (p && !used.has(p.historyId)) link(w, p)
    else pool.push(w)
  }
  let rest = plays.filter(p => !used.has(p.historyId)).sort(byMinute)
  // 2. Same minute: added here and sent (Trakt kept it at its minute), or a placeholder that happens to match.
  pool.sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || byMinute(a, b))
  const left: LocalWatch[] = []
  for (const w of pool) {
    const p = rest.find(x => sameMinute(x.watchedAt, w.watchedAt))
    if (p) { link(w, p); rest = rest.filter(x => x !== p) } else left.push(w)
  }
  if (opts.linkOnly) return { updates, inserts, removes }
  // 3. The rest in date order: Trakt's date wins.
  left.sort(byMinute)
  const add = (p: TraktPlay) => inserts.push({ watchedAt: storedWatchedAt(kind, p.watchedAt), historyId: p.historyId })
  if (opts.short) {
    if (!left.length) rest.forEach(add)
    return { updates, inserts, removes, held: left.slice(rest.length).map(w => w.id) }
  }
  const n = Math.min(left.length, rest.length)
  for (let i = 0; i < n; i++) link(left[i], rest[i])
  rest.slice(n).forEach(add)
  for (const w of left.slice(n)) removes.push(w.id)
  return { updates, inserts, removes }
}

interface WatchPlanInput {
  /** Items Trakt's watched summary lists (only these are matched). */
  watched: Set<string>
  /** The watches here, per item key. */
  local: Map<string, LocalWatch[]>
  /** Trakt's plays per item key, for the items whose history was read. */
  plays: Map<string, TraktPlay[]>
  /** Item keys whose history was read this run. */
  read: Set<string>
  /** Of those, the ones whose history may lack plays (shortHistories). */
  short?: Set<string>
  /** Item keys with a change still waiting in the outbox (or just sent). */
  pending: Set<string>
  /** Of those, the items whose only waiting change is a single-play remove waiting for the ids: linked only. */
  linkOnly?: Set<string>
}

function buildWatchPlan(input: WatchPlanInput): WatchPlan {
  const plan: WatchPlan = { updates: [], inserts: [], removes: [], skipped: [], held: [] }
  for (const key of [...input.watched].sort()) {
    if (!input.read.has(key)) continue
    const linkOnly = input.pending.has(key)
    if (linkOnly && !input.linkOnly?.has(key)) continue
    const plays = input.plays.get(key) ?? []
    if (!plays.length) { plan.skipped.push(key); continue }
    const kind = key.startsWith('movie:') ? 'movie' : 'episode'
    const m = matchItem(kind, input.local.get(key) ?? [], plays, { linkOnly, short: input.short?.has(key) })
    plan.updates.push(...m.updates)
    plan.inserts.push(...m.inserts.map(i => ({ ...i, key })))
    plan.removes.push(...m.removes)
    plan.held.push(...(m.held ?? []))
  }
  return plan
}

/**
 * The items of these titles whose history may lack plays: read from a list that was not whole (`cut`), or with fewer
 * plays than Trakt's own watched summary counts. The rest of an item's plays may still be on Trakt.
 */
function shortHistories(snap: TraktSnapshot, titles: SummaryTitle[], plays: Map<string, TraktPlay[]>, cut: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  const films = new Map(snap.watchedMovies.map(m => [m.item.ids.tmdb, m]))
  const shows = new Map(snap.watchedShows.map(s => [s.item.ids.tmdb, s]))
  for (const t of titles) {
    const counts: [string, number][] = t.kind === 'movie'
      ? [[watchKey.movie(t.tmdb), films.get(t.tmdb)?.plays ?? 0]]
      : (shows.get(t.tmdb)?.episodes ?? []).map(([season, episode, n]) => [watchKey.episode(t.tmdb, season, episode), n])
    for (const [key, n] of counts) if (cut.has(t.key) || (plays.get(key)?.length ?? 0) < n) out.add(key)
  }
  return out
}

const watchPlanSize = (p: WatchPlan) => p.updates.length + p.inserts.length + p.removes.length

/** Up to this many titles are read one by one; more, and the whole history is read at once. */
const HISTORY_TARGET_MAX = 25

interface HistoryTargets {
  /** TMDB id → Trakt id of the shows/movies whose history to read. */
  shows: Map<number, number>
  movies: Map<number, number>
  /** A title that needs reading has no Trakt id: only a full read can cover it. */
  needsFull: boolean
}

/** What the watches of one item here add up to: how many, the latest date, any not linked to a play yet. */
interface LocalPlays { count: number; latest: string | null; unlinked: boolean }

/** The per-item summary of a set of watches (the cache columns give the same count and latest date). */
function localPlays(watches: Map<string, LocalWatch[]>): Map<string, LocalPlays> {
  const out = new Map<string, LocalPlays>()
  for (const [key, ws] of watches) {
    const latest = ws.reduce<string | null>((x, w) => (minuteOf(w.watchedAt) > minuteOf(x) ? w.watchedAt : x), null)
    out.set(key, { count: ws.length, latest, unlinked: ws.some(w => w.historyId == null) })
  }
  return out
}

/**
 * The titles whose plays here differ from Trakt's watched summary (another
 * count, another latest date, or a watch not linked to a play yet) — their
 * history is read one by one when there are few. An item waiting in the
 * outbox is left out unless only a single-play remove waits there (`linkOnly`:
 * its watches get linked, so the remove can be told).
 */
function historyTargets(snap: TraktSnapshot, local: Map<string, LocalPlays>, pending: Set<string>, linkOnly: Set<string> = new Set()): HistoryTargets {
  const out: HistoryTargets = { shows: new Map(), movies: new Map(), needsFull: false }
  const differs = (key: string, plays: number, at: string | null) => {
    if (pending.has(key) && !linkOnly.has(key)) return false
    const mine = local.get(key)
    if (!mine || mine.count !== plays || mine.unlinked) return true
    return !!at && !sameMinute(mine.latest, at)
  }
  const want = (map: Map<number, number>, tmdb: number, trakt: number) => {
    if (trakt > 0) map.set(tmdb, trakt)
    else out.needsFull = true
  }
  for (const m of snap.watchedMovies) {
    const tmdb = m.item.ids.tmdb
    if (tmdb && differs(watchKey.movie(tmdb), m.plays, m.lastWatchedAt)) want(out.movies, tmdb, m.item.ids.trakt)
  }
  for (const s of snap.watchedShows) {
    const tmdb = s.item.ids.tmdb
    if (!tmdb) continue
    if (s.episodes.some(([season, episode, plays, at]) => differs(watchKey.episode(tmdb, season, episode), plays, at))) want(out.shows, tmdb, s.item.ids.trakt)
  }
  return out
}

/** A title of Trakt's watched summary: its key ('movie:<tmdb>' | 'show:<tmdb>'), TMDB and Trakt ids. */
interface SummaryTitle { key: string; kind: 'movie' | 'show'; tmdb: number; trakt: number }

/**
 * Every title Trakt's watched summary lists, in one fixed order — a whole
 * history read goes through them title by title and keeps its place
 * (trakt_sync_state.history_cursor = the last key done), so it resumes in the
 * next run instead of depending on one run's time.
 */
function summaryTitles(snap: TraktSnapshot): SummaryTitle[] {
  const out: SummaryTitle[] = []
  for (const m of snap.watchedMovies) if (m.item.ids.tmdb) out.push({ key: `movie:${m.item.ids.tmdb}`, kind: 'movie', tmdb: m.item.ids.tmdb, trakt: m.item.ids.trakt })
  for (const sh of snap.watchedShows) if (sh.item.ids.tmdb) out.push({ key: `show:${sh.item.ids.tmdb}`, kind: 'show', tmdb: sh.item.ids.tmdb, trakt: sh.item.ids.trakt })
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** The titles still to read after `cursor` ('' = from the start). */
const titlesAfter = (titles: SummaryTitle[], cursor: string) => titles.filter(t => t.key > cursor)

/** The item keys of one title in Trakt's summary (a movie's own key, a show's episodes). */
function titleItemKeys(snap: TraktSnapshot, title: SummaryTitle): string[] {
  if (title.kind === 'movie') return [watchKey.movie(title.tmdb)]
  const sh = snap.watchedShows.find(x => x.item.ids.tmdb === title.tmdb)
  return (sh?.episodes ?? []).map(([season, episode]) => watchKey.episode(title.tmdb, season, episode))
}

/**
 * A pull never removes a big part of the watches here by itself: more than
 * max(10, 10 %) of them at once waits for the owner's confirm (the Trakt
 * card's Review), like the library's own removals.
 */
function watchRemovalsNeedConfirm(removes: number, localCount: number): boolean {
  return removes > Math.max(10, Math.floor(localCount * 0.1))
}

/** The title ('movie:<tmdb>' | 'show:<tmdb>') of an item key. */
const titleOfItem = (key: string) => (key.startsWith('ep:') ? `show:${key.split(':')[1]}` : key)
/** A held-back or kept watch, as it is remembered: its item, then its Trakt play (its own id when it has none). */
const heldWatchId = (item: string, w: { id: string; historyId: number | null }) => `${item}|${w.historyId ?? w.id}`
const heldWatchItem = (id: string) => id.slice(0, id.indexOf('|'))
const heldWatchTitle = (id: string) => titleOfItem(heldWatchItem(id))

/** Every item Trakt's watched summary lists, by key. */
function summaryKeys(snap: TraktSnapshot): Set<string> {
  const out = new Set<string>()
  for (const m of snap.watchedMovies) if (m.item.ids.tmdb) out.add(watchKey.movie(m.item.ids.tmdb))
  for (const s of snap.watchedShows) {
    const tmdb = s.item.ids.tmdb
    if (tmdb) for (const [season, episode] of s.episodes) out.add(watchKey.episode(tmdb, season, episode))
  }
  return out
}

/** What to do with a removed watch's play: remove this one, nothing (it is gone), or wait for the ids. */
type PlayRemoval = { kind: 'remove'; historyId: number } | { kind: 'gone' } | { kind: 'wait' }

/**
 * The Trakt play a removed watch was — never a guess, and at most one. By its
 * own Trakt id (gone when Trakt no longer has it); without one, only a play in
 * that same minute (Trakt keeps a play at its whole minute, so a watch added
 * here at 20:15:37 is its play at 20:15) when Trakt has more plays there than
 * the watches left here account for (their linked plays — never touched — and
 * one each for the unlinked ones in that minute). No play there that a watch
 * left here doesn't hold: gone already (never added, or removed with the
 * whole item). Anything else waits until a pull has linked the title's
 * watches.
 */
function playToRemove(removed: { historyId: number | null; watchedAt: string | null }, plays: TraktPlay[], keep: { historyId: number | null; watchedAt: string | null }[]): PlayRemoval {
  if (removed.historyId != null) return plays.some(p => p.historyId === removed.historyId) ? { kind: 'remove', historyId: removed.historyId } : { kind: 'gone' }
  const minute = minuteOf(removed.watchedAt)
  const keptIds = new Set(keep.filter(k => k.historyId != null).map(k => k.historyId!))
  const open = plays.filter(p => minuteOf(p.watchedAt) === minute && !keptIds.has(p.historyId)).sort((a, b) => b.historyId - a.historyId)
  if (!open.length) return { kind: 'gone' }
  const claimed = keep.filter(k => k.historyId == null && minuteOf(k.watchedAt) === minute).length
  return open.length > claimed ? { kind: 'remove', historyId: open[0].historyId } : { kind: 'wait' }
}

const OSLO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' })
/** The Oslo day (YYYY-MM-DD) a play or watch falls on; '' for an unknown date. */
function osloWatchDay(iso: string | null | undefined): string {
  if (!iso || isUnknownWatchedAt(iso)) return ''
  const t = Date.parse(iso)
  return Number.isFinite(t) ? OSLO_DAY.format(t) : ''
}

/**
 * A done movie or episode plan's watch (migration 216) that Trakt already has: a play of that item on the watch's day
 * (Oslo) that the other watches here don't account for (their linked plays, and one each for the unlinked ones that
 * day) — the owner marked it on Trakt, then ticked the plan before a pull brought that play in. Its add is then not
 * sent (Trakt doesn't check duplicates); the next pull links the watch to that play (same item, Trakt's date wins).
 * `others` are the item's watches here without the tick's own.
 */
function tickPlayOnTrakt(tick: { watchedAt: string | null }, plays: TraktPlay[], others: { historyId: number | null; watchedAt: string | null }[]): boolean {
  const day = osloWatchDay(tick.watchedAt)
  if (!day) return false
  const keptIds = new Set(others.filter(k => k.historyId != null).map(k => k.historyId!))
  const open = plays.filter(p => osloWatchDay(p.watchedAt) === day && !keptIds.has(p.historyId)).length
  const claimed = others.filter(k => k.historyId == null && osloWatchDay(k.watchedAt) === day).length
  return open > claimed
}

/**
 * An add sent before whose answer never came (a limit, a lost connection, a stopped run): Trakt has it already when it
 * holds a play of the item in the add's own minute that the other watches here don't account for (playToRemove's
 * count). It is then not sent again — Trakt doesn't check duplicates. `others` are the item's watches here without the
 * add's own.
 */
function sentAddOnTrakt(add: { watchedAt: string | null }, plays: TraktPlay[], others: { historyId: number | null; watchedAt: string | null }[]): boolean {
  const keptIds = new Set(others.filter(k => k.historyId != null).map(k => k.historyId!))
  const open = plays.filter(p => sameMinute(p.watchedAt, add.watchedAt) && !keptIds.has(p.historyId)).length
  const claimed = others.filter(k => k.historyId == null && sameMinute(k.watchedAt, add.watchedAt)).length
  return open > claimed
}

/**
 * Outbox rows that cancel out before anything is sent — every waiting row,
 * whatever its next_retry_at, in send order (seq):
 *   · an add not sent yet, then a remove of that watch (removed, or re-dated):
 *     both go, Trakt never gets that play;
 *   · a remove, then an add of the same watch in the same minute (deleted,
 *     then Undo before the drain): both go, Trakt keeps the play it has.
 * Never across a whole-item remove (history_remove) of that item between the
 * two: it removes every play of the item, so what came before it and what
 * comes after it are both still needed. And never a row that may have reached
 * Trakt (`sent`: it went out and no answer said what became of it): dropped,
 * that play would come back with the next pull — or be missed there for good.
 */
function cancelledOutboxRows(rows: { id: string; op: string; item_key?: string | null; payload?: Record<string, unknown> | null; sent?: boolean }[]): string[] {
  const out: string[] = []
  const adds = new Map<string, { id: string; key: string }>()
  const removes = new Map<string, { id: string; at: string | null; key: string }>()
  for (const r of rows) {
    const key = r.item_key ?? ''
    if (r.op === 'history_remove') {
      for (const [w, a] of adds) if (a.key === key) adds.delete(w)
      for (const [w, x] of removes) if (x.key === key) removes.delete(w)
      continue
    }
    const watch = typeof r.payload?.watch_id === 'string' ? r.payload.watch_id : null
    if (!watch) continue
    const at = typeof r.payload?.watched_at === 'string' ? r.payload.watched_at : null
    if (r.op === 'history_add') {
      const rem = removes.get(watch)
      if (rem && sameMinute(rem.at, at)) { out.push(rem.id, r.id); removes.delete(watch); continue }
      if (!r.sent) adds.set(watch, { id: r.id, key })
    } else if (r.op === 'history_remove_play') {
      const add = adds.get(watch)
      if (add) { out.push(add.id, r.id); adds.delete(watch); continue }
      if (!r.sent) removes.set(watch, { id: r.id, at, key })
    }
  }
  return out
}

interface OutboxChange { id: string; op: string; item_key?: string | null; payload?: Record<string, unknown> | null }

/** What a change is about: `history`, `rating`, `watchlist`, `dropped`, `favorite`. Two families never wait for each other. */
const changeFamily = (op: string) => op.split('_')[0]

/** Whether `later` must stay behind `earlier`: both change one item's plays, and they are about the same watch, or one of
 *  them is about every play of it. Another watch of the same film is its own play. */
function mustFollow(earlier: OutboxChange, later: OutboxChange): boolean {
  if (earlier.item_key !== later.item_key || changeFamily(earlier.op) !== 'history' || changeFamily(later.op) !== 'history') return false
  return earlier.op === 'history_remove' || later.op === 'history_remove' || earlier.payload?.watch_id === later.payload?.watch_id
}

/** The changes that wait behind one that must go first: `stuck` itself, and what follows it (in send order). */
function waitBehind(rows: OutboxChange[], isStuck: (r: OutboxChange) => boolean): Set<string> {
  const stuck: OutboxChange[] = []
  for (const r of rows) if (isStuck(r) || stuck.some(s => mustFollow(s, r))) stuck.push(r)
  return new Set(stuck.map(r => r.id))
}

/**
 * Of everything but plays, only the last change of an item counts: a rating, a place on the watch list, a dropped show or
 * a heart is one state, not a count. The earlier ones go unsent — also one Trakt refuses for good (the account's
 * limit), which would otherwise be tried for ever, and one whose answer was lost: the last change says it all again.
 */
function supersededRows(rows: OutboxChange[]): string[] {
  const last = new Map<string, string>()
  const state = rows.filter(r => ['rating', 'watchlist', 'dropped', 'favorite'].includes(changeFamily(r.op)))
  for (const r of state) last.set(`${r.item_key}|${changeFamily(r.op)}`, r.id)
  return state.filter(r => last.get(`${r.item_key}|${changeFamily(r.op)}`) !== r.id).map(r => r.id)
}

/**
 * The items whose only waiting outbox rows are single-play removes (waiting
 * for Trakt's play ids): the pull links their watches instead of leaving
 * them alone, so those removes can be told. Items just sent this run (`sent`)
 * stay left alone.
 */
function linkOnlyKeys(rows: { op: string; item_key: string }[], sent: Iterable<string> = []): Set<string> {
  const other = new Set<string>(sent)
  const out = new Set<string>()
  for (const r of rows) if (r.op !== 'history_remove_play') other.add(r.item_key)
  for (const r of rows) if (r.op === 'history_remove_play' && !other.has(r.item_key)) out.add(r.item_key)
  return out
}

// ── traktManualMatch.ts ──
// The owner's picks for Trakt items that have no TMDB id (migration 200). A row is INPUT — the browser can write the table —
// so every value is checked here, and a pick only ever fills an id that Trakt did not give. Pure: the sync loads the rows,
// these functions decide what to use (verify-trakt-manual-match).

/** The biggest id the table's integer columns hold. */
const MAX_ID = 2_147_483_647

/** 'movie:123' — the kind and the TRAKT id. */
const matchKey = (kind: string, traktId: number) => `${kind}:${traktId}`

const goodId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_ID

/** The rows of trakt_manual_matches as a map (matchKey → TMDB id). A row that is not exactly a movie/show, a Trakt id and a TMDB id is dropped. */
function parseManualMatches(rows: unknown): Map<string, number> {
  const out = new Map<string, number>()
  if (!Array.isArray(rows)) return out
  for (const r of rows) {
    if (typeof r !== 'object' || r === null) continue
    const { kind, trakt_id, tmdb_id } = r as Record<string, unknown>
    if ((kind !== 'movie' && kind !== 'show') || !goodId(trakt_id) || !goodId(tmdb_id)) continue
    out.set(matchKey(kind, trakt_id), tmdb_id)
  }
  return out
}

function everyItem(snap: TraktSnapshot): TraktItem[] {
  return [
    ...snap.watchedMovies.map(x => x.item), ...snap.watchedShows.map(x => x.item), ...snap.watchlist.map(x => x.item),
    ...snap.ratings.map(x => x.item), ...snap.favorites.map(x => x.item), ...snap.dropped.map(x => x.item), ...snap.playback.map(x => x.item),
  ].filter((i): i is TraktItem => !!i)
}

interface ManualMatchResult {
  /** The picks used (matchKey → TMDB id) — what a per-title history read fills in. */
  used: Map<string, number>
  /** Picks left alone: Trakt gives that TMDB id to another item, or two picks name one title. */
  clashes: number
  /** Which picks (matchKey) were left alone — the unmatched list says why. */
  clashKeys: Set<string>
}

/** Why a pick was not used, as `trakt_unmatched` and the screen say it. */
const PICK_NOT_USED = 'Your pick was not used: that TMDB title is already linked to another Trakt item'

/**
 * A short fingerprint of the picks (the count and a hash of the sorted kind, Trakt id, TMDB id rows), kept in
 * trakt_sync_state: a sync that finds it changed reads Trakt even when Trakt itself has nothing new, so a save, a change or a
 * removal is linked at the next 30-minute run. Counts the rows, not only the used picks, so a delete changes it.
 */
function matchesFingerprint(matches: Map<string, number>): string {
  const lines = [...matches].map(([k, v]) => `${k}:${v}`).sort()
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (const ch of lines.join('\n')) {
    const c = ch.codePointAt(0)!
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${lines.length}:${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`
}

/**
 * Fills `ids.tmdb` of the snapshot's items that have none. Never overrides an id Trakt gave; a pick whose TMDB id Trakt
 * already gives to another item of the same kind (or that another pick also names) is not used — one library title never
 * stands for two Trakt items.
 */
function applyManualMatches(snap: TraktSnapshot, matches: Map<string, number>): ManualMatchResult {
  const used = new Map<string, number>()
  const clashKeys = new Set<string>()
  if (!matches.size) return { used, clashes: 0, clashKeys }
  const items = everyItem(snap)
  const taken = new Set<string>()
  for (const i of items) if (i.ids.tmdb) taken.add(`${i.type}:${i.ids.tmdb}`)
  let clashes = 0
  const claimed = new Map<string, string>()
  for (const i of items) {
    if (i.ids.tmdb || !(i.ids.trakt > 0)) continue
    const key = matchKey(i.type, i.ids.trakt)
    const tmdb = matches.get(key)
    if (tmdb === undefined) continue
    const title = `${i.type}:${tmdb}`
    const owner = claimed.get(title)
    if (taken.has(title) || (owner !== undefined && owner !== key)) { if (!clashKeys.has(key)) { clashes++; clashKeys.add(key) } continue }
    claimed.set(title, key)
    used.set(key, tmdb)
    i.ids.tmdb = tmdb
  }
  return { used, clashes, clashKeys }
}

/**
 * A history read's rows with the TMDB id filled from the used picks where Trakt's row has none (a per-title read returns
 * rows whose movie/show has the Trakt id only). The rows are copied, not changed.
 */
function fillHistoryIds(rows: unknown, used: Map<string, number>): unknown {
  if (!used.size || !Array.isArray(rows)) return rows
  return rows.map(r => {
    if (typeof r !== 'object' || r === null) return r
    const row = r as Record<string, unknown>
    const kind = row.type === 'movie' ? 'movie' : row.type === 'episode' ? 'show' : null
    const holder = kind === 'movie' ? row.movie : kind === 'show' ? row.show : null
    if (!kind || typeof holder !== 'object' || holder === null) return r
    const ids = (holder as Record<string, unknown>).ids
    if (typeof ids !== 'object' || ids === null) return r
    const have = (ids as Record<string, unknown>).tmdb
    const trakt = (ids as Record<string, unknown>).trakt
    if (have || typeof trakt !== 'number') return r
    const tmdb = used.get(matchKey(kind, trakt))
    if (tmdb === undefined) return r
    return { ...row, [kind === 'movie' ? 'movie' : 'show']: { ...(holder as object), ids: { ...(ids as object), tmdb } } }
  })
}

// ── followRules.ts ──
// What's new in a follow (media_follows → media_follow_events): the one rule
// for what counts as a NEW FILM, and which films still wait for the follow's
// Trakt list. Pure and import-free: trakt-api uses it when it writes events
// (copied in by scripts/sync-trakt-shared.mjs) and the app uses it when it
// shows them, so rows written under older rules stop showing at once.
// Verified by scripts/verify-media-follows.cjs.
//
// Root cause it fixes: "new" used to mean "not seen in TMDB's list before".
// TMDB lists change for old films all the time — a person gets a late credit
// (an uncredited cameo in Avengers: Endgame), a keyword or studio is tagged
// onto an old film, a studio's "newest 100" window shifts — so long-released
// films were reported as new. Now a title is new only by its OWN date, and
// only feature films count (no documentaries, TV movies, direct-to-video
// compilations, shorts, adult titles, cameos as oneself or archive footage).

/** TMDB movie genres that are not feature films for this feed: Documentary, TV Movie. */
const FOLLOW_NON_FEATURE_GENRES = [99, 10770]
/** A film released at most this many days before the check (or before the event was written) is still "new". */
const FOLLOW_NEW_WINDOW_DAYS = 30
/** TMDB runtimes below this are shorts. */
const FOLLOW_SHORT_MINUTES = 40

/** The fields TMDB returns on a movie in collection parts, /discover/movie and /person/{id}/movie_credits. */
interface FollowCandidate {
  id?: number
  adult?: boolean | null
  video?: boolean | null
  media_type?: string | null
  genre_ids?: number[] | null
  release_date?: string | null
  poster_path?: string | null
  character?: string | null
  job?: string | null
}

// A cast credit that isn't a role in the film: playing oneself, archive
// footage, an uncredited cameo, or narrating.
const FOLLOW_NOT_A_ROLE = [
  /^\s*(self|himself|herself|themselves|themself)\b/i,
  /\barchive(d)?\s+footage\b/i,
  /\(uncredited\)/i,
  /^\s*narrator\b/i,
]

/** Why a candidate is not a feature film for this follow kind, or null when it is one. */
function followRejectReason(r: FollowCandidate, kind: string): string | null {
  if (r.media_type && r.media_type !== 'movie') return 'not_movie'
  if (r.adult) return 'adult'
  if (r.video) return 'video'
  if ((r.genre_ids ?? []).some(g => FOLLOW_NON_FEATURE_GENRES.includes(g))) return 'non_feature_genre'
  if (!r.release_date && !r.poster_path) return 'stub'
  if (kind === 'director' && r.job !== 'Director') return 'not_director'
  if (kind === 'actor' && FOLLOW_NOT_A_ROLE.some(re => re.test(String(r.character ?? '')))) return 'not_a_role'
  return null
}

const isFollowFeature = (r: FollowCandidate, kind: string) => followRejectReason(r, kind) === null

const FOLLOW_DAY_MS = 864e5
const followDayOf = (iso: string) => iso.slice(0, 10)
function followMinusDays(isoDay: string, days: number): string {
  return new Date(Date.parse(`${isoDay.slice(0, 10)}T00:00:00Z`) - days * FOLLOW_DAY_MS).toISOString().slice(0, 10)
}

/**
 * True when a film with this release date is new as of `asOf` (an ISO date or
 * timestamp): not out yet, out within the last FOLLOW_NEW_WINDOW_DAYS days, or
 * announced without a date. A film released earlier is never new, however late
 * TMDB lists it.
 */
function isNewByDate(release: string | null | undefined, asOf: string): boolean {
  if (!release) return true
  return release.slice(0, 10) >= followMinusDays(followDayOf(asOf), FOLLOW_NEW_WINDOW_DAYS)
}

/** Details (/movie/{id}) say it isn't a coming feature film: a short, or cancelled. Missing values never reject. */
function followDetailsReject(d: { runtime?: number | null; status?: string | null } | null | undefined): string | null {
  if (!d) return null
  if (typeof d.runtime === 'number' && d.runtime > 0 && d.runtime < FOLLOW_SHORT_MINUTES) return 'short'
  if (String(d.status ?? '').toLowerCase() === 'canceled') return 'canceled'
  return null
}

/** Only real trailers: TMDB's 'Trailer' type on YouTube, not marked unofficial (teasers, clips, featurettes, bloopers… are left out). */
function isFollowTrailer(v: { site?: string | null; type?: string | null; official?: boolean | null; key?: string | null }): boolean {
  return v.site === 'YouTube' && v.type === 'Trailer' && v.official !== false && !!v.key
}

/** A stored event the app still shows: its title was new (or upcoming) on the day the event was written. */
function isShowableFollowEvent(e: { release_date: string | null; created_at: string }): boolean {
  return isNewByDate(e.release_date, e.created_at)
}

// ── The follow's linked Trakt list (media_follows.pending_list_ids, 136) ─────
// The list holds the follow's whole filmography: every film TMDB lists for the
// first time goes onto it. A film Trakt has not taken yet (its 420 account
// limit, an error, no Trakt sign-in at hand) waits in pending_list_ids and is
// sent again at the next check — it is never counted as done before Trakt
// took it.

/**
 * The films to send at this check: the ones still waiting, then the ones
 * TMDB lists for the first time. A waiting film TMDB no longer lists for the
 * follow is dropped — unless TMDB listed nothing (`listed` null or empty: a
 * bad answer never empties the queue).
 */
function followListToSend(pending: number[], fresh: number[], listed: Set<number> | null): number[] {
  const keep = listed && listed.size ? pending.filter(id => listed.has(id)) : pending
  return [...new Set([...keep, ...fresh])].filter(id => Number.isSafeInteger(id) && id > 0)
}

/** One attempt at the list: the ids in send order, how many of them (from the start) Trakt took, and its not_found answer. */
interface FollowListAttempt {
  ids: number[]
  accepted: number
  notFound: number[]
}

/**
 * What still waits after the attempt: every film not taken (a failed request
 * and everything after it), and a film Trakt said it doesn't know only while
 * it is still new by its own date (`stillNew`) — Trakt may not have added a
 * brand-new film yet. A film Trakt took is done.
 */
function followListPending(a: FollowListAttempt, stillNew: Set<number>): number[] {
  const taken = new Set(a.ids.slice(0, a.accepted))
  const left = a.ids.slice(a.accepted)
  for (const id of a.notFound) if (taken.has(id) && stillNew.has(id)) left.push(id)
  return [...new Set(left)]
}

// ── traktQueue.ts ──
// The Queue's server rules (migration 207), pure: GENERATED into trakt-api by
// scripts/sync-trakt-shared.mjs and checked by scripts/verify-media-queue.cjs.
//
// The Queue is one private Trakt list. Which one is decided by its Trakt list
// id, kept in `trakt_queue_lists` (written only by trakt-api; the database
// refuses to delete or change a row) — never by its name alone, which anyone
// can change on Trakt. It can never be deleted (owner, 24.11.2026).

const QUEUE_LIST_NAME = 'Queue'

const isQueueName = (name: string | null | undefined) =>
  (name ?? '').trim().toLowerCase() === QUEUE_LIST_NAME.toLowerCase()

/** The name "Queue" belongs to the Queue: only "+ Queue" makes it; a new list or a ✦ rule by that name is refused (here and in trakt-api). */
const QUEUE_NAME_TAKEN = 'The Queue already exists — use + Queue'

/** A Trakt list id as the app sends it: a positive whole number, or its digits (≤ 15) — never a slug or anything else (list_delete, a rule's fill). */
function strictListId(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/**
 * Which of the account's lists is the Queue: the oldest one the database
 * marks; with none marked, the oldest named "Queue" — `adopt` says it must be
 * marked now. Null: the account has no Queue (yet).
 */
function queueListOf<T extends { id: number | null; name: string }>(
  lists: readonly T[], marked: ReadonlySet<number>,
): { id: number; adopt: boolean } | null {
  const ids = (pick: (l: T) => boolean) => lists.filter(l => typeof l.id === 'number' && l.id > 0 && pick(l)).map(l => l.id as number).sort((a, b) => a - b)
  const known = ids(l => marked.has(l.id as number))
  if (known.length) return { id: known[0], adopt: false }
  const named = ids(l => isQueueName(l.name))
  return named.length ? { id: named[0], adopt: true } : null
}

interface QueueMovieItem { tmdb: number | null }

/**
 * The films that leave the Queue (owner, 24.11.2026: "Completed movie should
 * get out of the queue"): every film whose library status is Completed,
 * whenever and however it was watched (the app, Trakt, a scrobble). A film
 * being watched again is Watching (161), not Completed, so it stays until the
 * rewatch ends; adding a Completed film asks to start a rewatch first
 * (`useQueueAddCheck`). `status` maps a TMDB id to its library status.
 */
function queueMoviesCompleted(items: readonly QueueMovieItem[], status: ReadonlyMap<number, string>): number[] {
  const out = new Set<number>()
  for (const i of items) if (i.tmdb && status.get(i.tmdb) === 'completed') out.add(i.tmdb)
  return [...out]
}

/** Putting a title in the Queue asks to start a rewatch first: only a film the library has as Completed. */
const queueAddNeedsRewatch = (type: 'movie' | 'show', status: string | null | undefined) =>
  type === 'movie' && status === 'completed'

/* eslint-enable @typescript-eslint/no-unused-vars */
// </trakt-shared>

// ── Library side (service role, one user, writes marked x-trakt-sync) ───────
// deno-lint-ignore no-explicit-any
type Db = any // eslint-disable-line @typescript-eslint/no-explicit-any -- the helpers below take its query builders as loose records

const TMDB = 'https://api.themoviedb.org/3'
// TMDB's v4 read token (a JWT: three dot-separated parts), sent as `Authorization: Bearer` — never in the URL. Anything else
// (a pasted v3 key, a stray space or line break) reads as "not set": the run stops with a plain message, nothing is guessed.
const TMDB_TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const TMDB_TOKEN = () => { const t = (Deno.env.get('TMDB_READ_TOKEN') ?? '').trim(); return TMDB_TOKEN_SHAPE.test(t) ? t : '' }
const TMDB_TOKEN_MISSING = 'TMDB_READ_TOKEN is not set on the trakt-api function, or is not a TMDB "API Read Access Token" (the long one, not the 32-character API key): set it in Supabase → Edge Functions → Secrets'
const tmdbHeaders = () => ({ authorization: `Bearer ${TMDB_TOKEN()}`, accept: 'application/json' })

/** TMDB refused the key itself — every lookup would fail, so the run stops instead of guessing. */
class TmdbKeyError extends Error {
  constructor(message = 'TMDB rejected TMDB_READ_TOKEN on the trakt-api function (401) — put a valid TMDB API Read Access Token there') { super(message) }
}

// How long one TMDB lookup and one MDBList read get, a second try included.
const TMDB_CALL_MS = 10_000
const MDBLIST_CALL_MS = 20_000

/** One TMDB read. `until`: the end of the run that asks. */
async function tmdb(path: string, until: number, params: Record<string, string> = {}): Promise<AnyRec> {
  if (!TMDB_TOKEN()) throw new TmdbKeyError(TMDB_TOKEN_MISSING)
  const q = new URLSearchParams({ language: 'en-US', ...params })
  const answer = await callService(`${TMDB}${path}?${q}`, { headers: tmdbHeaders() }, { service: 'TMDB', limitMs: TMDB_CALL_MS, until, proof: 'API key' })
  if (answer.status === 401) throw new TmdbKeyError()
  if (answer.status === 404) throw new Error(`TMDB ${answer.status}: ${path}`)
  if (!answer.ok) throw serviceFailure(answer, 'API key')
  const body = answer.json()
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw unreadableAnswer('TMDB')
  return body as AnyRec
}

/** One title's details: an answer without that title's own id is not its details, and nothing is stored or decided from it. */
async function tmdbTitle(type: 'movie' | 'tv', id: number, until: number): Promise<AnyRec> {
  const d = await tmdb(`/${type}/${id}`, until)
  if (Number(d.id) !== id) throw unreadableAnswer('TMDB')
  return d
}

/** A list inside a TMDB answer; an answer without it is a failure, never "none". */
function tmdbRows(answer: AnyRec, key: string): AnyRec[] {
  if (!Array.isArray(answer[key])) throw unreadableAnswer('TMDB')
  return answer[key] as AnyRec[]
}

/** Runs `fn` over `items`, `limit` at a time. */
async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]) }
  }))
  return out
}

/** Every row of a query, past PostgREST's 1,000-row page. */
async function allRows(build: () => AnyRec): Promise<AnyRec[]> {
  const out: AnyRec[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (build() as { range: (a: number, b: number) => Promise<{ data: AnyRec[] | null; error: unknown }> }).range(from, from + 999)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

const one = (v: unknown): AnyRec | null => (Array.isArray(v) ? (v[0] as AnyRec) ?? null : (v as AnyRec) ?? null)
const yearOf = (d: unknown) => (typeof d === 'string' && d ? Number(d.slice(0, 4)) || null : null)

interface Local {
  lib: LocalLibrary
  movieEntry: Map<number, { movieId: string }>
  showEntry: Map<number, { entryId: string; seriesId: string }>
}

async function loadLocal(db: Db, userId: string, withWatchDates = false): Promise<Local> {
  const [mv, tv, eps, watches] = await Promise.all([
    allRows(() => db.from('user_movie_entries').select('id, movie_id, status, repeat_count, rating, watched_at, watchlist_rank, personal_note, rewatch_round, movie:movies(tmdb_id, title, release_date)').eq('user_id', userId).order('id')),
    allRows(() => db.from('user_tv_entries').select('id, tv_series_id, status, rating, watchlist_rank, personal_note, rewatch_round, tv_series:tv_series(tmdb_id, title, first_air_date)').eq('user_id', userId).order('id')),
    allRows(() => db.from('user_tv_episodes').select('id, season_number, episode_number, repeat_count, watched_at, tv_series:tv_series(tmdb_id)').eq('user_id', userId).not('watched_at', 'is', null).order('id')),
    // Each watch's own date only for the import, which sends them (a sync reads a title's watches when it reads its plays).
    withWatchDates
      ? allRows(() => db.from('media_watches').select('movie_entry_id, episode_id, watched_at').eq('user_id', userId).order('watched_at', { ascending: true, nullsFirst: true }).order('id'))
      : Promise.resolve([] as AnyRec[]),
  ])
  // Each watch's own date (migration 149), oldest first: the import sends those.
  const dates = new Map<string, (string | null)[]>()
  for (const w of watches) {
    const parent = String(w.episode_id ?? w.movie_entry_id)
    dates.set(parent, [...(dates.get(parent) ?? []), (w.watched_at as string) ?? null])
  }
  const movieEntry = new Map<number, { movieId: string }>()
  const showEntry = new Map<number, { entryId: string; seriesId: string }>()
  const lib: LocalLibrary = { movies: [], shows: [], episodes: [] }
  for (const r of mv) {
    const m = one(r.movie); const tmdbId = Number(m?.tmdb_id)
    if (!tmdbId) continue
    movieEntry.set(tmdbId, { movieId: String(r.movie_id) })
    lib.movies.push({ tmdbId, title: String(m?.title ?? ''), year: yearOf(m?.release_date), status: String(r.status), repeatCount: Number(r.repeat_count) || 0,
      rating: (r.rating as number) ?? null, watchedAt: (r.watched_at as string) ?? null, watchlistRank: (r.watchlist_rank as number) ?? null, note: (r.personal_note as string) || null,
      rewatchRound: (r.rewatch_round as number) ?? null, watches: withWatchDates ? dates.get(String(r.id)) : undefined })
  }
  for (const r of tv) {
    const t = one(r.tv_series); const tmdbId = Number(t?.tmdb_id)
    if (!tmdbId) continue
    showEntry.set(tmdbId, { entryId: String(r.id), seriesId: String(r.tv_series_id) })
    lib.shows.push({ tmdbId, title: String(t?.title ?? ''), year: yearOf(t?.first_air_date), status: String(r.status),
      rating: (r.rating as number) ?? null, watchlistRank: (r.watchlist_rank as number) ?? null, note: (r.personal_note as string) || null,
      rewatchRound: (r.rewatch_round as number) ?? null })
  }
  for (const r of eps) {
    const tmdbId = Number(one(r.tv_series)?.tmdb_id)
    if (tmdbId) lib.episodes.push({ tmdbId, season: Number(r.season_number), episode: Number(r.episode_number), repeatCount: Number(r.repeat_count) || 0, watchedAt: (r.watched_at as string) ?? null, watches: withWatchDates ? dates.get(String(r.id)) : undefined })
  }
  return { lib, movieEntry, showEntry }
}

// ── Watches (migration 149): Trakt's per-play history ⇄ media_watches ───────
// API (checked 14.10.2026 — API blueprint "Get watched history" / "Remove
// items from history" / "ID Lookup", and trakt/trakt-api's contract;
// docs/integrations/trakt.md, docs/trakt/REFERENCE.md §12): GET
// /sync/history/movies and /sync/history/{movies|shows}/{trakt id}
// (paginated, newest first; a limit above the endpoint's maximum is clamped,
// not refused) → [{id (64-bit: one play), watched_at, action, type, movie |
// episode + show}]; POST /sync/history/remove {ids: [..]} removes single
// plays → {deleted, not_found: {.., ids}}; GET /search/tmdb/{id}?type=movie|
// show → [{type, movie | show: {ids: {trakt}}}].
interface WatchRow extends LocalWatch {
  kind: 'movie' | 'episode'; movieEntryId: string | null; seriesId: string | null; season: number | null; episode: number | null
}
interface Watches { byKey: Map<string, LocalWatch[]>; rows: Map<string, WatchRow>; movieEntry: Map<number, string>; series: Map<number, string> }

/** The watches of some titles (by TMDB id), with what an insert needs: each movie's entry, each show's catalogue row. */
async function loadWatches(db: Db, userId: string, movieTmdbs: number[], showTmdbs: number[]): Promise<Watches> {
  const out: Watches = { byKey: new Map(), rows: new Map(), movieEntry: new Map(), series: new Map() }
  const entryTmdb = new Map<string, number>()
  for (const part of chunk(movieTmdbs, 200)) {
    const { data, error } = await db.from('user_movie_entries').select('id, movie:movies!inner(tmdb_id)').eq('user_id', userId).in('movie.tmdb_id', part)
    if (error) throw error
    for (const r of (data ?? []) as AnyRec[]) {
      const tmdb = Number(one(r.movie)?.tmdb_id)
      if (tmdb) { out.movieEntry.set(tmdb, String(r.id)); entryTmdb.set(String(r.id), tmdb) }
    }
  }
  const seriesTmdb = new Map<string, number>()
  for (const part of chunk(showTmdbs, 200)) {
    const { data, error } = await db.from('tv_series').select('id, tmdb_id').in('tmdb_id', part)
    if (error) throw error
    for (const r of (data ?? []) as AnyRec[]) { out.series.set(Number(r.tmdb_id), String(r.id)); seriesTmdb.set(String(r.id), Number(r.tmdb_id)) }
  }
  const cols = 'id, kind, movie_entry_id, tv_series_id, season_number, episode_number, watched_at, trakt_history_id, source, created_at'
  const rows: AnyRec[] = []
  for (const part of chunk([...entryTmdb.keys()], 200)) {
    rows.push(...await allRows(() => db.from('media_watches').select(cols).eq('user_id', userId).in('movie_entry_id', part).order('id')))
  }
  for (const part of chunk([...seriesTmdb.keys()], 100)) {
    rows.push(...await allRows(() => db.from('media_watches').select(cols).eq('user_id', userId).eq('kind', 'episode').in('tv_series_id', part).order('id')))
  }
  for (const r of rows) {
    const kind = r.kind === 'movie' ? 'movie' : 'episode'
    const tmdb = kind === 'movie' ? entryTmdb.get(String(r.movie_entry_id)) : seriesTmdb.get(String(r.tv_series_id))
    if (!tmdb) continue
    const key = kind === 'movie' ? watchKey.movie(tmdb) : watchKey.episode(tmdb, Number(r.season_number), Number(r.episode_number))
    const w: WatchRow = {
      id: String(r.id), watchedAt: (r.watched_at as string) ?? null, historyId: r.trakt_history_id == null ? null : Number(r.trakt_history_id),
      source: (r.source as WatchSource) ?? 'app', createdAt: (r.created_at as string) ?? null, kind,
      movieEntryId: (r.movie_entry_id as string) ?? null, seriesId: (r.tv_series_id as string) ?? null,
      season: r.season_number == null ? null : Number(r.season_number), episode: r.episode_number == null ? null : Number(r.episode_number),
    }
    out.rows.set(w.id, w)
    out.byKey.set(key, [...(out.byKey.get(key) ?? []), w])
  }
  return out
}

/**
 * What the watches here add up to per item, for deciding which titles to
 * read: an episode's count and latest date from its cache columns (the
 * trigger keeps them equal to its watches), a movie's from its watches (few),
 * and which items have a watch not linked to a play yet.
 */
async function loadLocalPlays(db: Db, userId: string, lib: LocalLibrary): Promise<Map<string, LocalPlays>> {
  const out = new Map<string, LocalPlays>()
  for (const e of lib.episodes) out.set(watchKey.episode(e.tmdbId, e.season, e.episode), { count: 1 + Math.max(0, e.repeatCount), latest: e.watchedAt ?? null, unlinked: false })
  const [movies, unlinked] = await Promise.all([
    allRows(() => db.from('media_watches').select('id, watched_at, trakt_history_id, entry:user_movie_entries!inner(movie:movies(tmdb_id))').eq('user_id', userId).eq('kind', 'movie').order('id')),
    allRows(() => db.from('media_watches').select('id, kind, season_number, episode_number, tv_series:tv_series(tmdb_id)').eq('user_id', userId).eq('kind', 'episode').is('trakt_history_id', null).order('id')),
  ])
  const byMovie = new Map<string, LocalWatch[]>()
  for (const r of movies) {
    const tmdb = Number(one(one(r.entry)?.movie)?.tmdb_id)
    if (!tmdb) continue
    const key = watchKey.movie(tmdb)
    byMovie.set(key, [...(byMovie.get(key) ?? []), { id: String(r.id), watchedAt: (r.watched_at as string) ?? null, historyId: r.trakt_history_id == null ? null : Number(r.trakt_history_id), source: 'app' }])
  }
  for (const [k, v] of localPlays(byMovie)) out.set(k, v)
  for (const r of unlinked) {
    const tmdb = Number(one(r.tv_series)?.tmdb_id)
    if (!tmdb) continue
    const key = watchKey.episode(tmdb, Number(r.season_number), Number(r.episode_number))
    const p = out.get(key)
    if (p) p.unlinked = true
  }
  return out
}

/** Every page of a history read, parsed. */
async function readHistory(path: string, token: Access, matches?: Map<string, number>) {
  const { rows, whole } = await getList(path, token)
  return { ...parseHistory(fillHistoryIds(rows, matches ?? new Map())), whole }
}

const WATCH_BATCH = 10

/** What syncWatches did, and what of the watches waits for the owner. `lost`: removals an earlier run held back can't be
 *  named any more (it was stopped before it stored them): the titles are read again by the next run. */
interface WatchRun { result: { read: number; wholeHistory: boolean; finished: boolean; applied: { linked: number; added: number; removed: number; waiting: number; staleLinks: number }; heldBack: number; unreadable: number; skipped: number; noTraktId: number; error: string | null }; held: Held[]; kept: string[]; lost: boolean }

/**
 * Trakt → watches, title by title (traktWatchPlan.ts), after the library
 * writes (so a new title already has its entry and the summary's
 * placeholders). The titles whose plays differ are read one by one; the
 * WHOLE history — first run after 149 or a reconnect (history_synced_at
 * NULL), Sync now, a progress reset, many or unidentified titles — goes title
 * by title too, keeping its place in trakt_sync_state.history_cursor, so it
 * resumes in the next run and never depends on one run's time. A pull never
 * removes many watches by itself (watchRemovalsNeedConfirm), nor any that a
 * history that may not be whole left out (shortHistories): those wait for the
 * owner's Review by their own ids (`held`). What the last question named
 * (`asked`) keeps waiting, and what the owner answered Keep to (`kept`) stays
 * in silence, until Trakt lists the play again or the watch is gone here.
 * `approved`: the ids the owner said yes to; their titles are read first, and
 * only what a whole history still lacks of them goes. No yes outlives its run
 * (trakt_sync_state.history_force is no longer set).
 * A play another watch still holds (23505) is skipped and counted. Items
 * whose only waiting change is a single-play remove (`linkOnly`) are read
 * and linked only, so that remove can be told before it is dropped.
 */
async function syncWatches(db: Db, userId: string, token: Access, snap: TraktSnapshot, lib: LocalLibrary, pending: Set<string>,
  opts: { full: boolean; approved?: ReadonlySet<string>; asked?: ReadonlySet<string>; kept?: ReadonlySet<string>; deadline: number; linkOnly?: Set<string>; matches?: Map<string, number> }): Promise<WatchRun> {
  const { data: st, error: stError } = await db.from('trakt_sync_state').select('history_synced_at, history_cursor, history_held_back').eq('user_id', userId).maybeSingle()
  if (stError) throw stError
  const state = (st ?? {}) as AnyRec
  let cursor = (state.history_cursor as string | null) ?? null
  const linkOnly = opts.linkOnly ?? new Set<string>()
  const approved = opts.approved ?? new Set<string>(), asked = opts.asked ?? new Set<string>(), kept = opts.kept ?? new Set<string>()
  const result: WatchRun['result'] = { read: 0, wholeHistory: false, finished: false, applied: { linked: 0, added: 0, removed: 0, waiting: 0, staleLinks: 0 }, heldBack: 0, unreadable: 0, skipped: 0, noTraktId: 0, error: null }
  const summary = new Map(summaryTitles(snap).map(t => [t.key, t]))
  const inLibrary = new Set([...lib.movies.map(m => `movie:${m.tmdbId}`), ...lib.shows.map(x => `show:${x.tmdbId}`)])
  // What waits, by title read in this run; the known ids a read settled: on Trakt again, gone here, or removed by a yes.
  const held = new Map<string, { many: Set<string>; short: Set<string> }>()
  const ended = new Set<string>()
  const askedNames = [...asked].filter(id => id.includes('|'))
  // A whole read under way whose stored count says more than the question names: a run was ended before it could store it.
  const nameless = cursor == null ? 0 : Math.max(0, Number(state.history_held_back ?? 0) - askedNames.length)
  // The watches read, and the ones Trakt lacks without the owner's answer: what waits already, and over the whole run — not
  // title by title: ten titles at a time, ten watches each time would never ask.
  let here = 0, lacking = nameless + askedNames.filter(id => !approved.has(id)).length
  // A known id stands while nothing said otherwise. A title that was not read, although there was time, no longer differs
  // from Trakt: nothing is left to ask about it — except one left alone for a change of its own.
  let missed: Set<string> | null = null
  const stands = (id: string) => inLibrary.has(heldWatchTitle(id)) && !ended.has(id)
  const differs = (id: string) => { const t = heldWatchTitle(id); return held.has(t) || !missed || missed.has(t) || result.wholeHistory || pending.has(heldWatchItem(id)) || !summary.has(t) }
  const waitsNow = () => {
    const many = new Set([...askedNames.filter(id => stands(id) && differs(id)), ...[...held.values()].flatMap(h => [...h.many])])
    const short = new Set([...held.values()].flatMap(h => [...h.short]))
    return ([['short', short], ['many', many]] as const).map(([why, ids]) => heldOf('watches', why, [...ids].map(id => [id]))).filter(h => h.count > 0)
  }
  // The titles whose history was read from a list that may not be whole.
  const cut = new Set<string>()

  const settle = async (batch: SummaryTitle[], batchPlays: KeyedPlay[], keepsPlace: boolean) => {
    if (!batch.length) return
    const read = new Set(batch.flatMap(t => titleItemKeys(snap, t)))
    const local = await loadWatches(db, userId, batch.filter(t => t.kind === 'movie').map(t => t.tmdb), batch.filter(t => t.kind === 'show').map(t => t.tmdb))
    const names = new Map([...local.byKey].flatMap(([key, ws]) => ws.map(w => [w.id, heldWatchId(key, w)] as const)))
    const plays = playsByKey(batchPlays)
    let plan = buildWatchPlan({ watched: read, local: local.byKey, plays, read, pending, linkOnly, short: shortHistories(snap, batch, plays, cut) })
    result.skipped += plan.skipped.length
    for (const t of batch) held.set(t.key, { many: new Set(), short: new Set() })
    const wait = (ids: string[], why: 'many' | 'short') => { for (const id of ids) held.get(heldWatchTitle(names.get(id)!))?.[why].add(names.get(id)!) }
    // Known from before, and settled by this read: the watch is gone here, or Trakt lists its play (again).
    const onTrakt = new Set(batchPlays.map(p => p.historyId)), nowLinked = new Set(plan.updates.map(u => u.id))
    const byName = new Map([...names].map(([id, name]) => [name, local.rows.get(id)!]))
    for (const name of [...askedNames, ...kept]) {
      if (!held.has(heldWatchTitle(name)) || !read.has(heldWatchItem(name))) continue
      const w = byName.get(name)
      if (!w || (w.historyId !== null && onTrakt.has(w.historyId)) || nowLinked.has(w.id)) ended.add(name)
    }
    // Kept: stays without a word. Yes: goes. Asked about: waits, however few. The rest is judged by how much it is.
    const nameOf = (id: string) => names.get(id)!
    const open = plan.removes.filter(id => !kept.has(nameOf(id)))
    const go = open.filter(id => approved.has(nameOf(id)))
    const known = open.filter(id => !approved.has(nameOf(id)) && wasAsked(asked, nameOf(id)))
    const fresh = open.filter(id => !approved.has(nameOf(id)) && !wasAsked(asked, nameOf(id)))
    here += local.rows.size
    lacking += fresh.length
    const ask = fresh.length > 0 && watchRemovalsNeedConfirm(lacking, here)
    wait(ask ? [...known, ...fresh] : known, 'many')
    // A cut history is never answered by a yes: what was asked about waits on, the rest only until a whole one comes.
    const missing = plan.held.filter(id => !kept.has(nameOf(id)))
    wait(missing.filter(id => wasAsked(asked, nameOf(id))), 'many')
    wait(missing.filter(id => !wasAsked(asked, nameOf(id))), 'short')
    plan = { ...plan, removes: ask ? go : [...go, ...fresh] }
    for (const id of plan.removes) ended.add(nameOf(id))
    const done = await applyWatchPlan(db, userId, local, plan)
    for (const k of Object.keys(result.applied) as (keyof typeof result.applied)[]) result.applied[k] += done[k]
    result.read += batch.length
    if (keepsPlace) {
      cursor = batch[batch.length - 1].key
      const { error } = await db.from('trakt_sync_state').update({ history_cursor: cursor, history_held_back: nameless + heldTotal(waitsNow()) }).eq('user_id', userId)
      if (error) throw error
    }
  }
  /** Reads and settles these titles; answers the ones there was no time for. */
  const readTitles = async (titles: SummaryTitle[], keepsPlace: boolean): Promise<SummaryTitle[]> => {
    // Many films: their whole history at once (a few pages).
    const films = titles.filter(t => t.kind === 'movie')
    const atOnce = films.length > (keepsPlace ? 1 : HISTORY_TARGET_MAX)
    if (atOnce) {
      const h = await readHistory('/sync/history/movies', token, opts.matches)
      result.unreadable += h.unreadable
      const wanted = new Set(films.map(t => watchKey.movie(t.tmdb)))
      if (!h.whole) films.forEach(t => cut.add(t.key))
      await settle(films, h.plays.filter(p => wanted.has(p.key)), keepsPlace)
    }
    const unread: SummaryTitle[] = []
    let batch: SummaryTitle[] = [], plays: KeyedPlay[] = []
    for (const t of titles) {
      if (atOnce && t.kind === 'movie') continue
      if (Date.now() > opts.deadline) { unread.push(t); continue }
      batch.push(t)
      if (!(t.trakt > 0)) { result.noTraktId++; continue }
      const h = await readHistory(`/sync/history/${t.kind === 'movie' ? 'movies' : 'shows'}/${t.trakt}`, token, opts.matches)
      result.unreadable += h.unreadable
      plays.push(...h.plays.filter(p => (t.kind === 'movie' ? p.key === watchKey.movie(t.tmdb) : p.kind === 'episode' && p.tmdbId === t.tmdb)))
      if (!h.whole) cut.add(t.key)
      if (batch.length >= WATCH_BATCH) { await settle(batch, plays, keepsPlace); batch = []; plays = [] }
    }
    await settle(batch, plays, keepsPlace)
    return unread
  }

  // The owner's yes first, title by title.
  const said = [...new Set([...approved].map(heldWatchTitle))].flatMap(key => summary.get(key) ?? [])
  let unread = await readTitles(said, false)

  let titles: SummaryTitle[] = []
  if (cursor == null && !opts.full && state.history_synced_at) {
    // A kept watch is no difference: its title is not read again and again for it.
    const mine = await loadLocalPlays(db, userId, lib)
    for (const id of kept) { const p = mine.get(heldWatchItem(id)); if (p) p.count-- }
    const targets = historyTargets(snap, mine, pending, linkOnly)
    if (!targets.needsFull && targets.shows.size + targets.movies.size <= HISTORY_TARGET_MAX) {
      titles = [
        ...[...targets.movies].map(([tmdb, trakt]) => ({ key: `movie:${tmdb}`, kind: 'movie' as const, tmdb, trakt })),
        ...[...targets.shows].map(([tmdb, trakt]) => ({ key: `show:${tmdb}`, kind: 'show' as const, tmdb, trakt })),
      ].filter(t => !held.has(t.key))
    } else cursor = ''
  } else if (cursor == null) cursor = ''
  if (cursor != null) {
    result.wholeHistory = true
    titles = titlesAfter([...summary.values()], cursor)
    const { error } = await db.from('trakt_sync_state').update({ history_cursor: cursor, history_force: false }).eq('user_id', userId)
    if (error) throw error
  }
  const left = await readTitles(titles, result.wholeHistory)
  unread = [...unread, ...left]

  missed = new Set(unread.map(t => t.key))
  const waits = waitsNow()
  result.heldBack = heldTotal(waits)
  if (result.wholeHistory && left.length === 0) {
    result.finished = true
    // history_synced_at set: the placeholders this read didn't link become ordinary watches (149's trigger).
    const { error } = await db.from('trakt_sync_state').update({ history_synced_at: new Date().toISOString(), history_cursor: null, history_held_back: result.heldBack }).eq('user_id', userId)
    if (error) throw error
  } else if (!result.wholeHistory) {
    const { error } = await db.from('trakt_sync_state').update({ history_held_back: result.heldBack }).eq('user_id', userId)
    if (error) throw error
  }
  return { result, held: waits, kept: [...kept].filter(stands), lost: nameless > 0 || waits.some(h => h.more) }
}

/** Rows one at a time after a chunk hit 23505 (a play another watch still holds): those are skipped and counted. */
async function writeWatchRows(db: Db, rows: AnyRec[], write: (rows: AnyRec[]) => Promise<{ error: unknown }>) {
  const r = { ok: 0, stale: 0, waiting: 0 }
  for (const part of chunk(rows, 500)) {
    const { error } = await write(part)
    if (!error) { r.ok += part.length; continue }
    const code = String((error as AnyRec).code)
    // 23505: a stale link — the play is still on another watch here. 23503: a
    // show with no library entry (its catalogue row failed this run) — next run.
    if (code !== '23505' && code !== '23503') throw error
    for (const row of part) {
      const one = await write([row])
      const c = one.error ? String((one.error as AnyRec).code) : null
      if (c && c !== '23505' && c !== '23503') throw one.error
      if (c === '23505') r.stale++
      else if (c === '23503') r.waiting++
      else r.ok++
    }
  }
  return r
}

async function applyWatchPlan(db: Db, userId: string, local: Watches, plan: WatchPlan) {
  const done = { linked: 0, added: 0, removed: 0, waiting: 0, staleLinks: 0 }
  // Updates, then additions, removals last: an item's watch count never passes 0 on the way.
  const upd = plan.updates.flatMap(u => {
    const w = local.rows.get(u.id)
    if (!w) return []
    // An upsert on id: the trigger keeps each watch's item (migration 149).
    return [{
      id: w.id, user_id: userId, kind: w.kind, movie_entry_id: w.movieEntryId, tv_series_id: w.seriesId,
      season_number: w.season, episode_number: w.episode, watched_at: u.watchedAt, trakt_history_id: u.historyId, source: u.source,
    }]
  })
  const u = await writeWatchRows(db, upd, rows => db.from('media_watches').upsert(rows, { onConflict: 'id' }))
  done.linked += u.ok; done.staleLinks += u.stale; done.waiting += u.waiting
  const rows = plan.inserts.flatMap((i): AnyRec[] => {
    const [kind, a, b, c] = i.key.split(':')
    const base = { user_id: userId, watched_at: i.watchedAt, trakt_history_id: i.historyId, source: 'trakt' }
    if (kind === 'movie') {
      const entry = local.movieEntry.get(Number(a))
      if (!entry) { done.waiting++; return [] }
      return [{ ...base, kind: 'movie', movie_entry_id: entry }]
    }
    const sid = local.series.get(Number(a))
    if (!sid) { done.waiting++; return [] }
    return [{ ...base, kind: 'episode', tv_series_id: sid, season_number: Number(b), episode_number: Number(c) }]
  })
  const ins = await writeWatchRows(db, rows, part => db.from('media_watches').insert(part))
  done.added += ins.ok; done.staleLinks += ins.stale; done.waiting += ins.waiting
  for (const part of chunk(plan.removes, 200)) {
    const { error } = await db.from('media_watches').delete().eq('user_id', userId).in('id', part)
    if (error) throw error
    done.removed += part.length
  }
  return done
}

/** TMDB show details for Completed vs Watching (and for creating new show rows). */
async function showInfo(ids: number[], until: number): Promise<{ info: Map<number, ShowInfo>; details: Map<number, AnyRec> }> {
  const info = new Map<number, ShowInfo>()
  const details = new Map<number, AnyRec>()
  if (!TMDB_TOKEN()) return { info, details }
  await pool(ids, 5, async id => {
    try {
      const d = await tmdbTitle('tv', id, until)
      details.set(id, d)
      info.set(id, { aired: airedEpisodes(d as Parameters<typeof airedEpisodes>[0]) })
    } catch (e) {
      if (e instanceof TmdbKeyError) throw e
      /* no TMDB details for this one show: its status is left as it is, never guessed */
    }
  })
  return { info, details }
}

function movieRow(d: AnyRec) {
  return {
    tmdb_id: d.id, title: d.title, original_title: d.original_title, overview: d.overview, release_date: d.release_date || null,
    runtime: d.runtime, status: d.status, poster_path: d.poster_path, backdrop_path: d.backdrop_path, genres: d.genres,
    tmdb_rating: d.vote_average, tmdb_vote_count: d.vote_count, metadata_json: d,
  }
}
function showRow(d: AnyRec) {
  return {
    tmdb_id: d.id, title: d.name, original_title: d.original_name, overview: d.overview, first_air_date: d.first_air_date || null,
    last_air_date: d.last_air_date || null, status: d.status, episode_run_time: ((d.episode_run_time as number[]) ?? [])[0] ?? null,
    number_of_seasons: d.number_of_seasons, number_of_episodes: d.number_of_episodes, poster_path: d.poster_path,
    backdrop_path: d.backdrop_path, genres: d.genres, tmdb_rating: d.vote_average, tmdb_vote_count: d.vote_count, metadata_json: d,
  }
}

/**
 * tmdb_id → catalogue row id, creating rows the library doesn't have yet from
 * TMDB. `failed` says why a title could not be created (it is retried on the
 * next run and listed in trakt_unmatched meanwhile).
 */
async function catalogIds(db: Db, table: 'movies' | 'tv_series', ids: number[], details: Map<number, AnyRec>, until: number): Promise<{ map: Map<number, string>; failed: Map<number, string> }> {
  const map = new Map<number, string>()
  const failed = new Map<number, string>()
  for (const part of chunk(ids, 200)) {
    const { data, error } = await db.from(table).select('id, tmdb_id').in('tmdb_id', part)
    if (error) throw error
    for (const r of data ?? []) map.set(Number(r.tmdb_id), String(r.id))
  }
  const missing = ids.filter(id => !map.has(id))
  if (missing.length && !TMDB_TOKEN()) {
    for (const id of missing) failed.set(id, 'TMDB_READ_TOKEN is not set on the trakt-api function')
    return { map, failed }
  }
  await pool(missing, 4, async id => {
    try {
      const d = details.get(id) ?? await tmdbTitle(table === 'movies' ? 'movie' : 'tv', id, until)
      const { data, error } = await db.from(table).upsert(table === 'movies' ? movieRow(d) : showRow(d), { onConflict: 'tmdb_id' }).select('id').single()
      if (error) throw error
      map.set(id, String(data.id))
    } catch (e) {
      if (e instanceof TmdbKeyError) throw e
      failed.set(id, e instanceof Error ? e.message : String((e as AnyRec)?.message ?? e))
    }
  })
  return { map, failed }
}

interface Writes {
  movies: MovieWrite[]; shows: ShowWrite[]; episodes: EpisodeWrite[]
  movieDeletes?: number[]; showDeletes?: number[]; episodeDeletes?: EpisodeRef[]
}

/** A title that could not be added this run (its catalogue row could not be created). */
interface Unadded { kind: 'movie' | 'show'; tmdbId: number; item: TraktItem | null; reason: string }

async function applyWrites(db: Db, userId: string, local: Local, w: Writes, details: Map<number, AnyRec>, until: number) {
  const now = new Date().toISOString()
  const done = { movies: 0, shows: 0, episodes: 0, removed: 0, skippedNew: 0, skippedEpisodes: 0 }
  const unadded: Unadded[] = []

  const movieIds = new Map([...local.movieEntry].map(([k, v]) => [k, v.movieId]))
  const newMovies = w.movies.map(m => m.tmdbId).filter(id => !movieIds.has(id))
  const mc = await catalogIds(db, 'movies', newMovies, new Map(), until)
  for (const [k, v] of mc.map) movieIds.set(k, v)
  const mRows = w.movies.flatMap(m => {
    const movieId = movieIds.get(m.tmdbId)
    if (!movieId) {
      done.skippedNew++
      unadded.push({ kind: 'movie', tmdbId: m.tmdbId, item: m.item, reason: `TMDB lookup failed: ${mc.failed.get(m.tmdbId) ?? 'no catalogue row'}` })
      return []
    }
    return [{ user_id: userId, movie_id: movieId, status: m.status, repeat_count: m.repeatCount, watched_at: m.watchedAt,
      rating: m.rating, watchlist_rank: m.watchlistRank, trakt_synced_at: now }]
  })
  for (const part of chunk(mRows, 500)) {
    const { error } = await db.from('user_movie_entries').upsert(part, { onConflict: 'user_id,movie_id' })
    if (error) throw error
    done.movies += part.length
  }

  const seriesIds = new Map([...local.showEntry].map(([k, v]) => [k, v.seriesId]))
  const entryBySeries = new Map([...local.showEntry.values()].map(v => [v.seriesId, v.entryId]))
  const newShows = w.shows.map(s => s.tmdbId).filter(id => !seriesIds.has(id))
  const sc = await catalogIds(db, 'tv_series', newShows, details, until)
  for (const [k, v] of sc.map) seriesIds.set(k, v)
  const sRows = w.shows.flatMap(s => {
    const seriesId = seriesIds.get(s.tmdbId)
    if (!seriesId) {
      done.skippedNew++
      unadded.push({ kind: 'show', tmdbId: s.tmdbId, item: s.item, reason: `TMDB lookup failed: ${sc.failed.get(s.tmdbId) ?? 'no catalogue row'}` })
      return []
    }
    return [{ user_id: userId, tv_series_id: seriesId, status: s.status, rating: s.rating, watchlist_rank: s.watchlistRank, trakt_synced_at: now }]
  })
  for (const part of chunk(sRows, 500)) {
    const { data, error } = await db.from('user_tv_entries').upsert(part, { onConflict: 'user_id,tv_series_id' }).select('id, tv_series_id')
    if (error) throw error
    for (const r of data ?? []) entryBySeries.set(String(r.tv_series_id), String(r.id))
    done.shows += part.length
  }

  // An episode whose show has no entry (its catalogue row failed, or the show
  // waits in the outbox) is counted, never silently dropped.
  const eRows = w.episodes.flatMap(e => {
    const seriesId = seriesIds.get(e.tmdbId)
    const entryId = seriesId && entryBySeries.get(seriesId)
    if (!seriesId || !entryId) { done.skippedEpisodes++; return [] }
    return [{ user_id: userId, tv_entry_id: entryId, tv_series_id: seriesId, season_number: e.season,
      episode_number: e.episode, watched_at: e.watchedAt, repeat_count: e.repeatCount }]
  })
  for (const part of chunk(eRows, 500)) {
    const { error } = await db.from('user_tv_episodes').upsert(part, { onConflict: 'user_id,tv_series_id,season_number,episode_number' })
    if (error) throw error
    done.episodes += part.length
  }

  const movieDel = (w.movieDeletes ?? []).map(id => movieIds.get(id)).filter(Boolean) as string[]
  for (const part of chunk(movieDel, 200)) {
    const { error } = await db.from('user_movie_entries').delete().eq('user_id', userId).in('movie_id', part)
    if (error) throw error
    done.removed += part.length
  }
  const showDel = (w.showDeletes ?? []).map(id => seriesIds.get(id)).filter(Boolean) as string[]
  for (const part of chunk(showDel, 200)) {
    const { error } = await db.from('user_tv_entries').delete().eq('user_id', userId).in('tv_series_id', part)
    if (error) throw error
    done.removed += part.length
  }
  const bySeries = new Map<string, EpisodeRef[]>()
  for (const e of w.episodeDeletes ?? []) {
    const sid = seriesIds.get(e.tmdbId)
    if (sid) bySeries.set(sid, [...(bySeries.get(sid) ?? []), e])
  }
  for (const [sid, refs] of bySeries) {
    for (const part of chunk(refs, 50)) {
      const { error } = await db.from('user_tv_episodes').delete().eq('user_id', userId).eq('tv_series_id', sid)
        .or(part.map(r => `and(season_number.eq.${r.season},episode_number.eq.${r.episode})`).join(','))
      if (error) throw error
      done.removed += part.length
    }
  }
  return { done, unadded }
}

// ── trakt_manual_matches (migration 200) ─────────────────────────────────────
// The owner's pick of a TMDB title for a Trakt item with no TMDB id. A row is INPUT (the browser writes the table): the pure
// rules in traktManualMatch.ts keep only a movie/show with two positive integers, fill only ids Trakt did not give, and skip
// a pick that would put two Trakt items on one title. Only the integers are used — every address is built from them.
// Table absent (this function deployed before migration 200): no picks. Any other failure stops the run — a run that
// could not read the picks would treat a matched title as gone from Trakt.
const MANUAL_MATCH_ROWS_MAX = 5000
async function loadManualMatches(db: Db, userId: string): Promise<Map<string, number>> {
  const rows: AnyRec[] = []
  for (let from = 0; from < MANUAL_MATCH_ROWS_MAX; from += 1000) {
    const { data, error } = await db.from('trakt_manual_matches').select('kind, trakt_id, tmdb_id').eq('user_id', userId).order('id').range(from, from + 999)
    if (error) { if (['42P01', 'PGRST205'].includes(String(error.code))) return new Map(); throw error }
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return parseManualMatches(rows)
}

/**
 * The picks' fingerprint (matchesFingerprint) is kept in trakt_sync_state.matches_fingerprint (200): a run that finds it
 * changed reads Trakt even when Trakt has nothing new. A database without the column (200 not applied) never pulls for it.
 */
async function storedPickFingerprint(db: Db, userId: string): Promise<{ supported: boolean; value: string }> {
  const { data, error } = await db.from('trakt_sync_state').select('matches_fingerprint').eq('user_id', userId).maybeSingle()
  if (error) { if (['42703', 'PGRST204'].includes(String(error.code))) return { supported: false, value: '' }; throw error }
  return { supported: true, value: String((data as AnyRec | null)?.matches_fingerprint ?? '') || matchesFingerprint(new Map()) }
}
async function storePickFingerprint(db: Db, userId: string, fingerprint: string) {
  const { error } = await db.from('trakt_sync_state').update({ matches_fingerprint: fingerprint }).eq('user_id', userId)
  if (error && !['42703', 'PGRST204'].includes(String(error.code))) throw error
}

// ── trakt_unmatched (migration 116) ──────────────────────────────────────────
// Trakt items this app could not take in: no TMDB id on Trakt (never guessed),
// or a TMDB lookup that failed (retried every run). Rewritten on every run
// that reads Trakt, so a title that comes in later leaves the list.
async function recordUnmatched(db: Db, userId: string, snap: TraktSnapshot, unadded: Unadded[], clashKeys: Set<string> = new Set()): Promise<number> {
  const rows = new Map<string, AnyRec>()
  const add = (i: TraktItem | null, reason: string) => {
    if (!i || !i.ids.trakt) return
    rows.set(`${i.type}:${i.ids.trakt}`, { user_id: userId, kind: i.type, trakt_id: i.ids.trakt, title: i.title || 'Untitled', year: i.year, ids: i.ids, reason })
  }
  const all: TraktItem[] = [
    ...snap.watchedMovies.map(x => x.item), ...snap.watchedShows.map(x => x.item), ...snap.watchlist.map(x => x.item),
    ...snap.ratings.map(x => x.item), ...snap.favorites.map(x => x.item), ...snap.dropped.map(x => x.item), ...snap.playback.map(x => x.item),
  ]
  for (const i of all) if (i && !i.ids.tmdb) add(i, clashKeys.has(matchKey(i.type, i.ids.trakt)) ? PICK_NOT_USED : 'No TMDB id on Trakt — pick the title by hand')
  for (const u of unadded) add(u.item, `${u.reason} — retried on the next sync`)
  const { error: delError } = await db.from('trakt_unmatched').delete().eq('user_id', userId)
  if (delError) { if (['42P01', 'PGRST205'].includes(String(delError.code))) return 0; throw delError }
  for (const part of chunk([...rows.values()], 500)) {
    const { error } = await db.from('trakt_unmatched').upsert(part, { onConflict: 'user_id,kind,trakt_id' })
    if (error) throw error
  }
  return rows.size
}

/** Fills trakt/imdb/tvdb ids on catalogue rows; a clash with another row is skipped, never forced. */
async function backfillIds(db: Db, items: TraktItem[]) {
  await pool(items, 5, async i => {
    const patch: AnyRec = { trakt_id: i.ids.trakt || null, trakt_slug: i.ids.slug, imdb_id: i.ids.imdb }
    if (i.type === 'show') patch.tvdb_id = i.ids.tvdb
    const { error } = await db.from(i.type === 'movie' ? 'movies' : 'tv_series').update(patch).eq('tmdb_id', i.ids.tmdb)
    if (error && error.code !== '23505') throw error
  })
}

// ── The outbox: app → Trakt ──────────────────────────────────────────────────
const OUTBOX_PATHS: Record<string, string> = {
  history_add: '/sync/history', history_remove: '/sync/history/remove', history_remove_play: '/sync/history/remove',
  rating_add: '/sync/ratings', rating_remove: '/sync/ratings/remove',
  watchlist_add: '/sync/watchlist', watchlist_remove: '/sync/watchlist/remove',
  dropped_add: '/users/hidden/dropped', dropped_remove: '/users/hidden/dropped/remove',
  favorite_add: '/sync/favorites', favorite_remove: '/sync/favorites/remove',
}

/** One Trakt request body for a run of same-op outbox rows. */
function outboxBody(op: string, rows: AnyRec[]): AnyRec {
  const movies: AnyRec[] = []
  const shows: AnyRec[] = []
  const eps = new Map<number, Map<number, AnyRec[]>>()
  for (const r of rows) {
    const p = (r.payload ?? {}) as AnyRec
    const extra: AnyRec = {}
    if (op === 'history_add' && p.watched_at) extra.watched_at = p.watched_at
    // A movie marked watched with no date is Trakt's "unknown date", which
    // Trakt itself stores and returns as the epoch.
    if (op === 'history_add' && !p.watched_at && p.type === 'movie') extra.watched_at = '1970-01-01T00:00:00.000Z'
    if (op === 'rating_add') extra.rating = p.rating
    if (p.type === 'movie') movies.push({ ids: { tmdb: p.tmdb }, ...extra })
    else if (p.type === 'show') shows.push({ ids: { tmdb: p.tmdb }, ...extra })
    else if (p.type === 'episode') {
      const seasons = eps.get(Number(p.tmdb)) ?? new Map<number, AnyRec[]>()
      seasons.set(Number(p.season), [...(seasons.get(Number(p.season)) ?? []), { number: p.episode, ...extra }])
      eps.set(Number(p.tmdb), seasons)
    }
  }
  for (const [tmdbId, seasons] of eps) {
    shows.push({ ids: { tmdb: tmdbId }, seasons: [...seasons].map(([number, episodes]) => ({ number, episodes })) })
  }
  return op.startsWith('dropped') ? { shows } : { movies, shows }
}

const notFoundCount = (res: AnyRec) => Object.values((res.not_found ?? {}) as AnyRec)
  .reduce((n: number, v) => n + (Array.isArray(v) ? v.length : 0), 0)

/**
 * The next request: the first row's op, plus every later row of that op
 * (≤ 100) whose item has no earlier row still waiting — so "remove K1, add K1,
 * remove K2, add K2" goes as one remove and one add, and each item's own rows
 * still go in order.
 */
function pickBatch(rows: AnyRec[], most = 100): AnyRec[] {
  const op = rows[0].op
  const batch = [rows[0]]
  const blocked = new Set<string>()
  for (let k = 1; k < rows.length && batch.length < most; k++) {
    const r = rows[k]
    const key = String(r.item_key)
    if (r.op === op && !blocked.has(key)) batch.push(r)
    else blocked.add(key)
  }
  return batch
}

/** A title's Trakt id: the catalogue's, else Trakt's ID lookup by TMDB id (then kept on the catalogue row). */
async function traktIdOf(db: Db, token: Access, type: 'movie' | 'show', tmdb: number, onTraktCall?: () => void): Promise<number | null> {
  const table = type === 'movie' ? 'movies' : 'tv_series'
  const { data } = await db.from(table).select('trakt_id').eq('tmdb_id', tmdb).maybeSingle()
  const known = Number((data as AnyRec | null)?.trakt_id)
  if (known > 0) return known
  // A caller that budgets its Trakt calls counts this lookup (216's drain check).
  onTraktCall?.()
  const found = (await get(`/search/tmdb/${tmdb}?type=${type}`, token)).data
  // No list is no answer: read as "Trakt has no such title" it would let an add go out unchecked.
  if (!Array.isArray(found)) throw unreadableAnswer('Trakt')
  const hit = (found as AnyRec[]).find(r => r?.type === type)
  const trakt = Number(((hit?.[type] as AnyRec | undefined)?.ids as AnyRec | undefined)?.trakt)
  if (!(trakt > 0)) return null
  const { error } = await db.from(table).update({ trakt_id: trakt }).eq('tmdb_id', tmdb)
  if (error && error.code !== '23505') throw error
  return trakt
}

/** The watches an item still has here (what a lookup must not take a play from). */
async function itemWatches(db: Db, userId: string, p: AnyRec): Promise<{ historyId: number | null; watchedAt: string | null }[]> {
  const rows = (q: { data: AnyRec[] | null; error: unknown }) => {
    if (q.error) throw q.error
    return (q.data ?? []).map(r => ({ historyId: r.trakt_history_id == null ? null : Number(r.trakt_history_id), watchedAt: (r.watched_at as string) ?? null }))
  }
  if (p.type === 'movie') {
    const { data: mv } = await db.from('movies').select('id').eq('tmdb_id', p.tmdb).maybeSingle()
    if (!mv) return []
    const { data: entry } = await db.from('user_movie_entries').select('id').eq('user_id', userId).eq('movie_id', (mv as AnyRec).id).maybeSingle()
    if (!entry) return []
    return rows(await db.from('media_watches').select('trakt_history_id, watched_at').eq('movie_entry_id', (entry as AnyRec).id))
  }
  const { data: tv } = await db.from('tv_series').select('id').eq('tmdb_id', p.tmdb).maybeSingle()
  if (!tv) return []
  return rows(await db.from('media_watches').select('trakt_history_id, watched_at').eq('user_id', userId)
    .eq('tv_series_id', (tv as AnyRec).id).eq('season_number', p.season).eq('episode_number', p.episode))
}

/** What a single-play remove says while it waits for Trakt's play ids: it has not been sent. */
const WAITING_FOR_IDS = "waiting for Trakt's play ids"

/** How long a single-play remove may wait for Trakt's play ids before it is dropped and reported. */
const WAIT_FOR_IDS_DAYS = 7

/**
 * The Trakt plays a run of removed watches were (149) — never a guess
 * (playToRemove): the history id a remove carries, else a play in that same
 * minute (Trakt keeps whole minutes, 241) that no watch left here accounts
 * for, read from the title's history. `waiting` rows can't be told yet (before
 * the first link of the watches to their plays, or a play there that a watch
 * left here may still be): they stay in the outbox; `gone` ones have nothing
 * left to remove.
 */
async function playIdsToRemove(db: Db, userId: string, token: Access, rows: AnyRec[], linked: boolean, picks?: Map<string, number>) {
  const out = { ids: [] as number[], waiting: [] as AnyRec[], gone: [] as AnyRec[] }
  const byTitle = new Map<string, AnyRec[]>()
  for (const r of rows) {
    const p = (r.payload ?? {}) as AnyRec
    const id = Number(p.history_id)
    if (Number.isSafeInteger(id) && id > 0) { out.ids.push(id); continue }
    // Not linked yet: the watches here may still be placeholders — wait for the first pull.
    if (!linked) { out.waiting.push(r); continue }
    const title = `${p.type === 'movie' ? 'movie' : 'show'}:${Number(p.tmdb)}`
    byTitle.set(title, [...(byTitle.get(title) ?? []), r])
  }
  for (const [title, list] of byTitle) {
    const [type, tmdb] = title.split(':')
    const trakt = await traktIdOf(db, token, type as 'movie' | 'show', Number(tmdb))
    if (!trakt) { out.waiting.push(...list); continue }
    // The picks fill the TMDB id of a matched title's rows, so its play is found; the item_key filter below still decides which play.
    const { plays, whole } = await readHistory(`/sync/history/${type === 'movie' ? 'movies' : 'shows'}/${trakt}`, token, picks)
    for (const r of list) {
      const p = (r.payload ?? {}) as AnyRec
      const taken = new Set(out.ids)
      const mine = plays.filter(x => x.key === String(r.item_key) && !taken.has(x.historyId))
      const verdict = playToRemove({ historyId: null, watchedAt: (p.watched_at as string) ?? null }, mine, await itemWatches(db, userId, p))
      if (verdict.kind === 'remove') out.ids.push(verdict.historyId)
      // A play a cut history does not show may still be there: the remove waits.
      else if (verdict.kind === 'gone' && whole) out.gone.push(r)
      else out.waiting.push(r)
    }
  }
  out.ids = [...new Set(out.ids)]
  return out
}

/** What the drain does with a run of adds: `skip` — Trakt already has it (a tick's add with a play of that day, 216; an
 *  add sent before without an answer, with a play of that minute): not sent; `later` — not checked before the run's
 *  deadline (stays in the outbox for the next run); `undone` — sent before, not on Trakt, and taken away here since: not
 *  sent, only to be removed again; `unsure` — sent before, and not in a history that may not be whole: not sent on a
 *  guess, looked for again later; `reads` — the Trakt calls made for it, history reads and Trakt id
 *  lookups (counted in the run's call budget). */
interface AddCheck { skip: Set<string>; later: Set<string>; undone: Set<string>; unsure: Set<string>; reads: number }

/** An outbox row that went out before: its answer may have been lost, so what it asked for may be done. */
const wentOut = (r: AnyRec) => Number(r.attempts ?? 0) > 0 && r.last_error !== WAITING_FOR_IDS

/**
 * The adds of this batch that Trakt already has. Two kinds are looked up; every other add is sent as before:
 *   · a done movie or episode plan's watch (migration 216; tickPlayOnTrakt): the owner marked it on Trakt, then ticked
 *     the plan before a pull brought that play in. Which adds are a tick's is read from the ledger task_link_effects
 *     (written only by the database's trigger, never the browser);
 *   · an add that went out before (sentAddOnTrakt): its answer may have been lost, and a second one is a second play.
 * One history read per title (as playIdsToRemove), none after the deadline (those adds wait for the next run). A title
 * whose read fails: a tick's add is sent as before (a failed check never holds up the outbox), but an add that went out
 * before is not sent on a guess — the run stops there and the outbox waits, unless Trakt itself says it does not know
 * the title. A dead sign-in (401) always stops the run.
 */
async function addsOnTrakt(db: Db, userId: string, token: Access, rows: AnyRec[], deadline: number, takenAway: ReadonlySet<string>, picks?: Map<string, number>): Promise<AddCheck> {
  const out: AddCheck = { skip: new Set(), later: new Set(), undone: new Set(), unsure: new Set(), reads: 0 }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const titled = rows.filter(r => {
    const p = (r.payload ?? {}) as AnyRec
    return (p.type === 'movie' || p.type === 'episode') && Number(p.tmdb) > 0
  })
  const watchIds = titled.map(r => String((r.payload as AnyRec).watch_id ?? '')).filter(id => UUID.test(id))
  const { data, error } = watchIds.length
    ? await db.from('task_link_effects').select('after').eq('user_id', userId).in('effect', ['movie_watched', 'episode_watched']).in('after->>watch_id', watchIds)
    : { data: [], error: null }
  // Before 211 (no ledger): no tick has a watch.
  if (error && !['42P01', 'PGRST205'].includes(String(error.code))) throw error
  const ticks = new Set(((data ?? []) as AnyRec[]).map(r => String(((r.after ?? {}) as AnyRec).watch_id ?? '')))
  const byTitle = new Map<string, AnyRec[]>()
  for (const r of titled) {
    const p = r.payload as AnyRec
    if (!ticks.has(String(p.watch_id)) && !wentOut(r)) continue
    const title = `${p.type === 'movie' ? 'movie' : 'show'}:${Number(p.tmdb)}`
    byTitle.set(title, [...(byTitle.get(title) ?? []), r])
  }
  for (const [title, list] of byTitle) {
    if (Date.now() >= deadline) { for (const r of list) out.later.add(String(r.id)); continue }
    const [type, tmdb] = title.split(':')
    let plays: KeyedPlay[], whole: boolean
    try {
      const trakt = await traktIdOf(db, token, type as 'movie' | 'show', Number(tmdb), () => { out.reads++ })
      if (!trakt) continue
      out.reads++
      ;({ plays, whole } = await readHistory(`/sync/history/${type === 'movie' ? 'movies' : 'shows'}/${trakt}`, token, picks))
    } catch (e) {
      if (e instanceof TraktError && e.status === 401) throw e
      const refused = e instanceof TraktError && e.status < 500 && e.status !== 429
      if (!refused && list.some(wentOut)) throw e
      continue // the check failed: these adds go as before
    }
    for (const r of list) {
      const p = r.payload as AnyRec
      const mine = plays.filter(x => x.key === String(r.item_key))
      // The item's other watches here: all of them but one unlinked watch in the tick's own minute (the tick's).
      const all = await itemWatches(db, userId, p)
      const own = all.findIndex(w => w.historyId == null && sameMinute(w.watchedAt, (p.watched_at as string) ?? null))
      const others = own < 0 ? all : all.filter((_, i) => i !== own)
      const add = { watchedAt: (p.watched_at as string) ?? null }
      if ((ticks.has(String(p.watch_id)) && tickPlayOnTrakt(add, mine, others)) || (wentOut(r) && sentAddOnTrakt(add, mine, others))) out.skip.add(String(r.id))
      else if (wentOut(r) && !whole) out.unsure.add(String(r.id))
      else if (wentOut(r) && takenAway.has(String(r.id))) out.undone.add(String(r.id))
    }
  }
  return out
}

/** Trakt read the change and said no (the account's limit, a value or a title it won't take): nothing was done, and the
 *  same again gets the same answer. Trakt being down, busy or refusing the sign-in is none of these. */
const isRefusal = (e: unknown): e is TraktError => e instanceof TraktError && [400, 404, 405, 409, 412, 420, 422].includes(e.status)

/** These rows wait for their next try: 2, 4, 8 … at most 60 minutes. */
async function putOff(db: Db, rows: AnyRec[], why: string) {
  const attempts = Number(rows[0]?.attempts ?? 0) + 1
  for (const part of chunk(rows.map(r => String(r.id)), 200)) {
    await db.from('trakt_outbox').update({
      attempts, last_error: why, next_retry_at: new Date(Date.now() + Math.min(2 ** attempts, 60) * 60_000).toISOString(),
    }).in('id', part)
  }
}

/** A bundle Trakt failed on (5xx) or didn't answer twice goes in at most this many parts from then on: one by one up to
 *  this size, a larger one in two tries. Each change still goes out once per run; an outage's backlog of watches, which
 *  are looked up one by one first, may take a few runs. */
const PARTS = 12
/** So many 5xx in a row, and it is Trakt that is down, not one change it breaks on. */
const DOWN_AFTER = 3
const isBroken = (e: unknown) => e instanceof TraktError && e.status >= 500
const failedTwice = (r: AnyRec) => wentOut(r) && Number(r.attempts) >= 2

/** The rows as the pure rules read them (traktWatchPlan.ts). */
const change = (r: AnyRec): OutboxChange => ({ id: String(r.id), op: String(r.op), item_key: String(r.item_key), payload: (r.payload ?? null) as AnyRec | null })

async function drainOutbox(db: Db, userId: string, token: Access, deadline: number, linked: boolean, picks?: Map<string, number>) {
  const out = { sent: 0, notFound: 0, failed: 0, left: 0, waitingForIds: 0, dropped: 0, alreadyOnTrakt: 0, error: null as string | null, notes: null as NoteDrain | null }
  const sentKeys: string[] = []
  const all = await db.from('trakt_outbox').select('id, op, item_key, payload, attempts, last_error, next_retry_at').eq('user_id', userId).order('seq').limit(5000)
  if (all.error && !missingColumn(all.error)) throw all.error
  let queue = (all.data ?? []) as AnyRec[]
  // A watch added and removed (or re-dated, or deleted and put back) before
  // anything was sent: those rows cancel out across EVERY waiting row, whatever
  // its next_retry_at — but never a row that went out before (its answer may
  // have been lost, so Trakt may hold it), and never across a whole-item remove
  // of the same item between them. Of everything but plays, only the last change of an item is sent.
  const history = queue.filter(r => ['history_add', 'history_remove_play', 'history_remove'].includes(String(r.op)))
  const unsent = new Set([...cancelledOutboxRows(history.map(r => ({ ...change(r), sent: wentOut(r) }))), ...supersededRows(queue.map(change))])
  for (const part of chunk([...unsent], 200)) {
    const { error } = await db.from('trakt_outbox').delete().in('id', part)
    if (error) throw error
  }
  queue = queue.filter(r => !unsent.has(String(r.id)))
  // seq (migration 120) is the true insert order; created_at ties inside one trigger call.
  // A never-tried single-play remove is due at once: 149 queues it 7 days
  // ahead only so the trakt-api it replaced can't drop it mid-deploy.
  const startedAt = new Date().toISOString()
  const base = () => db.from('trakt_outbox').select('id, op, item_key, payload, attempts, last_error, created_at')
    .eq('user_id', userId)
    .or(`next_retry_at.lte."${startedAt}",and(op.eq.history_remove_play,attempts.eq.0)`)
  let res = await base().order('seq').limit(500)
  if (res.error && missingColumn(res.error)) res = await base().order('created_at').order('id').limit(500)
  if (res.error) throw res.error
  // The plays of one item go out in the order they were changed: a watch that waits out a failed try holds back what
  // follows it (mustFollow). A remove sent before the add it takes back would leave that play on Trakt, and the next pull
  // brings it here. Another watch, and everything that is not a play, never waits for it.
  const later = new Set(queue.filter(r => wentOut(r) && Date.parse(String(r.next_retry_at)) > Date.parse(startedAt)).map(r => String(r.id)))
  const behind = waitBehind(queue.map(change), r => later.has(r.id))
  const waiting = ((res.data ?? []) as AnyRec[]).filter(r => !behind.has(String(r.id)))
  // The adds whose watch, or whole item, was taken away here again after they were queued.
  const takenAway = new Set<string>()
  history.forEach((r, i) => {
    if (r.op !== 'history_add') return
    const watch = (r.payload as AnyRec | null)?.watch_id
    if (history.slice(i + 1).some(x => x.item_key === r.item_key && (x.op === 'history_remove' || (x.op === 'history_remove_play' && !!watch && (x.payload as AnyRec | null)?.watch_id === watch)))) takenAway.add(String(r.id))
  })
  // Notes (136) go in their own pass, one title at a time: a note never waits
  // behind, or holds up, any other change.
  const noteRows = waiting.filter(r => NOTE_OPS.has(String(r.op)))
  let rows = waiting.filter(r => !NOTE_OPS.has(String(r.op)))
  let calls = 0
  // How many rows of an op go together: halved while Trakt refuses them, until the one it means stands alone; a part of
  // them (PARTS) once Trakt failed on them twice.
  const most = new Map<string, number>()
  let broken = 0
  // What Trakt has not failed on twice goes first, then what it did, the fewest tries first: failing changes in front of
  // a good one would otherwise stop every run (DOWN_AFTER) before its turn. What must follow another counts as that one.
  const hard = waitBehind(rows.map(change), r => rows.some(x => String(x.id) === r.id && failedTwice(x)))
  const tries = new Map<string, number>()
  rows.forEach((r, i) => tries.set(String(r.id), !hard.has(String(r.id)) ? 0 : Math.max(Number(r.attempts ?? 0),
    ...rows.slice(0, i).filter(b => mustFollow(change(b), change(r))).map(b => tries.get(String(b.id)) ?? 0))))
  rows.sort((x, y) => (tries.get(String(x.id)) ?? 0) - (tries.get(String(y.id)) ?? 0))
  while (rows.length && calls < 40 && Date.now() < deadline) {
    const fresh = rows.filter(r => !hard.has(String(r.id)))
    const from = fresh.length ? fresh : rows
    const op = String(from[0].op)
    if (!fresh.length && !most.has(op)) {
      const together = pickBatch(rows)
      // The third try in parts; a part that failed as one goes one by one.
      if (together.some(failedTwice)) most.set(op, together.some(r => Number(r.attempts) > 2) ? 1 : Math.ceil(together.length / PARTS))
    }
    const batch = pickBatch(from, most.get(op))
    let ids = batch.map(r => r.id)
    const path = OUTBOX_PATHS[op]
    try {
      if (op === 'history_remove_play') {
        // One play per removed watch — by its Trakt id, or an exact match; never a guess.
        const r = await playIdsToRemove(db, userId, token, batch, linked, picks)
        const now = Date.now()
        const old = r.waiting.filter(x => now - Date.parse(String(x.created_at)) > WAIT_FOR_IDS_DAYS * 864e5)
        const still = r.waiting.filter(x => !old.includes(x))
        if (still.length) {
          // Not an error: they wait for a pull to link the title's watches to their plays.
          const { error } = await db.from('trakt_outbox').update({
            attempts: Number(still[0].attempts ?? 0) + 1, last_error: WAITING_FOR_IDS,
            next_retry_at: new Date(now + 30 * 60_000).toISOString(),
          }).in('id', still.map(x => x.id))
          if (error) throw error
          out.waitingForIds += still.length
        }
        // Waited a week without an exact match: dropped and reported (the next pull shows what Trakt has).
        out.dropped += old.length
        out.notFound += r.gone.length
        if (r.ids.length) {
          const sent = await post(path, token, { ids: r.ids })
          out.notFound += notFoundCount(sent)
          calls++
          broken = 0
        }
        const keep = new Set(still.map(x => x.id))
        ids = ids.filter(id => !keep.has(id))
        const { error: delError } = ids.length ? await db.from('trakt_outbox').delete().in('id', ids) : { error: null }
        if (delError) throw delError
        out.sent += ids.length - old.length - r.gone.length
        sentKeys.push(...batch.filter(x => !keep.has(x.id)).map(x => String(x.item_key)))
        const taken = new Set(batch.map(x => x.id))
        rows = rows.filter(x => !taken.has(x.id))
        continue
      }
      // An add Trakt already has (a tick's with a play of that day, 216; one sent before without an answer) is not sent:
      // a pull links the two. One not checked before the deadline waits in the outbox for the next run.
      const check = op === 'history_add' ? await addsOnTrakt(db, userId, token, batch, deadline, takenAway, picks) : null
      calls += check?.reads ?? 0
      const send = check ? batch.filter(r => ![check.skip, check.later, check.undone, check.unsure].some(x => x.has(String(r.id)))) : batch
      if (check?.later.size) ids = ids.filter(id => !check.later.has(String(id)))
      if (check?.unsure.size) {
        await putOff(db, batch.filter(r => check.unsure.has(String(r.id))), 'Trakt’s history of it stopped early, so whether Trakt has this watch is looked up again before it is sent a second time')
        ids = ids.filter(id => !check.unsure.has(String(id)))
        const after = waitBehind(rows.map(change), r => check.unsure.has(r.id))
        rows = rows.filter(r => !after.has(String(r.id)))
      }
      if (path && send.length) {
        // An add is counted before it goes out: if no answer comes back, or this run is stopped, the next run looks on
        // Trakt for it instead of adding the play a second time.
        if (op === 'history_add') {
          const { error } = await db.from('trakt_outbox').update({ attempts: Number(batch[0].attempts ?? 0) + 1, last_error: 'sent to Trakt, no answer yet' }).in('id', send.map(r => r.id))
          if (error) throw error
        }
        const sent = await post(path, token, outboxBody(op, send))
        out.notFound += notFoundCount(sent)
        calls++
        broken = 0
      }
      const { error: delError } = ids.length ? await db.from('trakt_outbox').delete().in('id', ids) : { error: null }
      if (delError) throw delError
      out.sent += send.length
      out.alreadyOnTrakt += check?.skip.size ?? 0
      sentKeys.push(...send.map(r => String(r.item_key)))
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (e instanceof TraktError && e.status === 401) throw e
      calls++
      await sleep(1100) // a failed write counts as one too: the next waits its second
      if (isRefusal(e) && batch.length > 1) { most.set(op, Math.ceil(batch.length / 2)); continue }
      // Trakt broke on a part of what it broke on before: that part waits, the others still get their try.
      const partOnly = isBroken(e) && batch.some(failedTwice) && ++broken < DOWN_AFTER
      if (!partOnly) most.delete(op)
      // The account is full: every other row of this op would hear the same.
      const refused = isRefusal(e) && e.status === 420 ? rows.filter(r => r.op === op) : batch.filter(r => ids.includes(r.id))
      await putOff(db, refused, message)
      out.failed += refused.length
      out.error = message
      if (!isRefusal(e) && !partOnly) break // Trakt is down or busy: the rest waits for the next run
      // A change refused for good, or one Trakt keeps breaking on, stops only what must follow it.
      const no = new Set(refused.map(r => String(r.id)))
      const after = waitBehind(rows.map(change), r => no.has(r.id))
      rows = rows.filter(r => !after.has(String(r.id)))
      continue
    }
    const taken = new Set(ids)
    rows = rows.filter(r => !taken.has(r.id))
  }
  if (noteRows.length) {
    const notes = await drainNotes(db, userId, token, noteRows, deadline)
    out.notes = notes.result
    sentKeys.push(...notes.keys)
  }
  const { count } = await db.from('trakt_outbox').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  out.left = count ?? 0
  return { ...out, sentKeys }
}

const FAMILY_NAME: Record<string, string> = { history: 'watched', rating: 'rating', watchlist: 'watchlist', dropped: 'dropped', favorite: 'favorite', note: 'note' }

/** The changes Trakt did not take when they were tried, for the card: "Film 1 (watchlist), Film 2 (rating) — why". */
async function stuckChanges(db: Db, userId: string): Promise<string | null> {
  const { data, error } = await db.from('trakt_outbox').select('op, payload, last_error').eq('user_id', userId)
    .gt('attempts', 0).neq('last_error', WAITING_FOR_IDS).order('seq').limit(200)
  if (error || !data?.length) return null
  const rows = (data as AnyRec[]).map(r => ({ p: (r.payload ?? {}) as AnyRec, family: FAMILY_NAME[changeFamily(String(r.op))] ?? 'change', why: String(r.last_error ?? '').split(' — ')[0] }))
  const named = [...new Map(rows.map(r => [`${r.p.type === 'movie' ? 'movies' : 'tv_series'}|${Number(r.p.tmdb)}|${r.family}`, r])).entries()]
  const titles = new Map<string, string>()
  for (const table of ['movies', 'tv_series'] as const) {
    const ids = named.slice(0, 3).filter(([k]) => k.startsWith(`${table}|`)).map(([, r]) => Number(r.p.tmdb))
    if (!ids.length) continue
    const found = await db.from(table).select('tmdb_id, title').in('tmdb_id', ids)
    for (const r of (found.data ?? []) as AnyRec[]) titles.set(`${table}|${r.tmdb_id}`, String(r.title))
  }
  const names = named.slice(0, 3).map(([k, r]) => `${titles.get(k.slice(0, k.lastIndexOf('|'))) ?? 'A title'} (${r.family})`)
  return `${names.join(', ')}${named.length > 3 ? ` and ${named.length - 3} more` : ''} — ${named[0][1].why}`
}

// ── Notes (migration 136): personal_note ↔ the Trakt note on a movie/show ────
// API (checked 07.10.2026 — API blueprint "Notes" + trakt/trakt-api's contract,
// docs/trakt/REFERENCE.md §12): POST /notes {movie|show, notes} → 201 {id, …};
// PUT /notes/{id} {notes} → 200; DELETE /notes/{id} → 204; GET
// /users/me/notes/{movies|shows} (paginated) → [{attached_to, type, movie|show,
// note}]; ≤ 500 characters; a note on a movie/show is always private;
// 420 = the account's note limit (VIP: none); 404 = item not found;
// last_activities.notes.updated_at moves when any note changes.
const NOTE_OPS = new Set(['note_set', 'note_remove'])
const NOTE_TABLE = { movie: 'user_movie_entries', show: 'user_tv_entries' } as const
// Trakt takes one write per second and a run must end well inside the
// function's time limit, so notes go a few at a time; the rest wait for the
// next sync (every 30 minutes, or Sync now).
/** Titles the outbox drain sends per run (each is one or two Trakt writes). */
const NOTE_DRAIN_MAX = 15
/** Trakt writes one full comparison makes per run. */
const NOTE_SYNC_WRITES = 15
const NOTE_LIMIT = 'Trakt’s note limit for your account is reached (Trakt VIP has none): the notes Trakt doesn’t have stay in the app and are sent once there is room'

/** Trakt will not take it as sent: the note stays as it is (the next full comparison tries again). */
const isNoteRefusal = (e: unknown) => e instanceof TraktError && [404, 409, 420, 422].includes(e.status)

function noteFailureMessage(e: unknown): string {
  if (e instanceof TraktError) {
    if (e.status === 420) return NOTE_LIMIT
    if (e.status === 404) return 'Trakt doesn’t know a title by its TMDB id, so its note stays in the app only'
    if (e.status === 409) return 'Trakt would not delete a note (HTTP 409), so it stays on Trakt'
    if (e.status === 422) return 'Trakt refused a note’s text (HTTP 422), so it stays in the app only'
  }
  return e instanceof Error ? e.message : String((e as AnyRec)?.message ?? e)
}

/** Every note on a movie or show itself. A row this app can't read stops the comparison (never read as "no note"). */
async function readTraktNotes(token: Access): Promise<{ notes: TraktNote[]; short: Set<TraktNoteType> }> {
  const out: TraktNote[] = []
  const short = new Set<TraktNoteType>()
  for (const type of ['movie', 'show'] as const) {
    const list = await getList(`/users/me/notes/${type}s`, token, 100)
    if (!list.whole) short.add(type)
    const parsed = parseTraktNotes(list.rows, type)
    if (parsed.unreadable) {
      throw new Error(`Trakt sent your ${type} notes in a shape this app can’t read (${parsed.unreadable} entr${parsed.unreadable === 1 ? 'y' : 'ies'}) — no note was changed`)
    }
    out.push(...parsed.notes)
  }
  return { notes: out, short }
}

interface NoteEntry { entryId: string; updatedAt: string | null; local: LocalNote }

/** Every movie and show entry's note fields, by note key. */
async function loadLocalNotes(db: Db, userId: string): Promise<Map<string, NoteEntry>> {
  const byKey = new Map<string, NoteEntry>()
  for (const type of ['movie', 'show'] as const) {
    const join = type === 'movie' ? 'c:movies(tmdb_id)' : 'c:tv_series(tmdb_id)'
    const rows = await allRows(() => db.from(NOTE_TABLE[type])
      .select(`id, personal_note, trakt_note_id, trakt_note_text, updated_at, ${join}`).eq('user_id', userId).order('id'))
    for (const r of rows) {
      const tmdb = Number(one(r.c)?.tmdb_id)
      if (!tmdb) continue
      byKey.set(traktNoteKey(type, tmdb), {
        entryId: String(r.id), updatedAt: (r.updated_at as string) ?? null,
        local: { type, tmdb, note: (r.personal_note as string) ?? null, noteId: r.trakt_note_id != null ? Number(r.trakt_note_id) : null, synced: (r.trakt_note_text as string) ?? null },
      })
    }
  }
  return byKey
}

/** One title's entry (null when the title is not in the library). */
async function readNoteEntry(db: Db, userId: string, type: TraktNoteType, tmdb: number) {
  const { data: c, error: ce } = await db.from(type === 'movie' ? 'movies' : 'tv_series').select('id').eq('tmdb_id', tmdb).maybeSingle()
  if (ce) throw ce
  if (!c) return null
  const { data, error } = await db.from(NOTE_TABLE[type]).select('id, personal_note, trakt_note_id, trakt_note_text')
    .eq('user_id', userId).eq(type === 'movie' ? 'movie_id' : 'tv_series_id', (c as AnyRec).id).maybeSingle()
  if (error) throw error
  if (!data) return null
  const r = data as AnyRec
  return {
    entryId: String(r.id), note: (r.personal_note as string) ?? null,
    noteId: r.trakt_note_id != null ? Number(r.trakt_note_id) : null, synced: (r.trakt_note_text as string) ?? null,
  }
}

/** A note's text on Trakt now, or null when it is gone there (404). */
async function readTraktNote(token: Access, id: number): Promise<string | null> {
  try {
    const n = (await get(`/notes/${id}`, token)).data as AnyRec | null
    const text = typeof n?.notes === 'string' ? n.notes.trim() : ''
    return text || null
  } catch (e) {
    if (e instanceof TraktError && e.status === 404) return null
    throw e
  }
}

/** Stores (or clears) an entry's link to its Trakt note; false when the entry is gone. Never touches personal_note. */
async function writeNoteLink(db: Db, type: TraktNoteType, entryId: string, id: number | null, text: string | null): Promise<boolean> {
  const { data, error } = await db.from(NOTE_TABLE[type]).update({ trakt_note_id: id, trakt_note_text: text }).eq('id', entryId).select('id')
  if (error) throw error
  return (data ?? []).length > 0
}

/**
 * Puts a note on Trakt: updates note `id` (a 404 means it is gone there, so
 * it is added again), or adds one to the movie/show by its TMDB id (Trakt
 * makes a movie/show note private by itself). Returns the note id — null
 * when Trakt's answer carried none (the next full comparison links it).
 * A new note's text is stored before it goes out, without an id: if the answer
 * is lost, the next comparison knows Trakt's note by it (traktNotes.ts).
 */
async function sendNote(db: Db, token: Access, type: TraktNoteType, tmdb: number, entryId: string, id: number | null, text: string): Promise<number | null> {
  if (id) {
    try {
      const r = await put(`/notes/${id}`, token, { notes: text })
      const same = Number(r.id)
      return Number.isSafeInteger(same) && same > 0 ? same : id
    } catch (e) {
      if (!(e instanceof TraktError && e.status === 404)) throw e
    }
  }
  // The title left the library meanwhile: there is nothing to put on Trakt.
  if (!(await writeNoteLink(db, type, entryId, null, text))) return null
  const r = await post('/notes', token, { [type]: { ids: { tmdb } }, notes: text }).catch(async (e: unknown) => {
    // Refused: no note was made, so there is no answer to look for.
    if (isNoteRefusal(e)) await writeNoteLink(db, type, entryId, null, null).catch(() => false)
    throw e
  })
  const added = Number(r.id)
  return Number.isSafeInteger(added) && added > 0 ? added : null
}

interface NoteDrain { sent: number; refused: number; failed: number; deferred: number; warning: string | null; error: string | null }

/**
 * The outbox's note changes, one title at a time: whatever was queued, Trakt
 * is made to hold the note as it is here NOW (noteDrainStep). A refusal
 * (note limit, unknown title) drops the change — the note stays in the app
 * and the next full comparison tries again; any other failure waits and is
 * retried, without holding up other titles.
 */
async function drainNotes(db: Db, userId: string, token: Access, rows: AnyRec[], deadline: number): Promise<{ result: NoteDrain; keys: string[] }> {
  const result: NoteDrain = { sent: 0, refused: 0, failed: 0, deferred: 0, warning: null, error: null }
  const keys: string[] = []
  const groups = new Map<string, AnyRec[]>()
  for (const r of rows) groups.set(String(r.item_key), [...(groups.get(String(r.item_key)) ?? []), r])
  const drop = async (ids: unknown[]) => {
    const { error } = await db.from('trakt_outbox').delete().in('id', ids)
    if (error) throw error
  }
  let limitReached = false
  let handled = 0
  for (const [key, group] of groups) {
    if (handled >= NOTE_DRAIN_MAX || Date.now() > deadline) break
    handled++
    const ids = group.map(r => r.id)
    const p = (group[0].payload ?? {}) as AnyRec
    const type: TraktNoteType = p.type === 'show' ? 'show' : 'movie'
    const tmdb = Number(p.tmdb)
    try {
      if (!Number.isSafeInteger(tmdb) || tmdb <= 0) { await drop(ids); continue }
      const removedIds = group.filter(r => r.op === 'note_remove').map(r => Number(((r.payload ?? {}) as AnyRec).note_id))
      const entry = await readNoteEntry(db, userId, type, tmdb)
      const step = noteDrainStep(entry, removedIds)
      // Trakt's copy first: a note edited (or deleted) on Trakt since the last
      // sync must not be overwritten or deleted by this queued change. The
      // full comparison decides instead (both changed → Trakt wins; an edit is
      // never lost to a delete), so it is made due and the change dropped.
      if (entry && validNoteId(entry.noteId) && (step.send || step.deletes.includes(entry.noteId))) {
        const onTrakt = await readTraktNote(token, entry.noteId)
        if ((onTrakt ?? null) !== noteForTrakt(entry.synced)) {
          await drop(ids)
          const { error } = await db.from('trakt_sync_state').update({ notes_synced_at: null }).eq('user_id', userId)
          if (error) throw error
          result.deferred++
          continue
        }
      }
      // A new note that went out before without an answer may be on Trakt already. The full comparison reads Trakt's
      // notes first and knows it by the text that was sent: it then brings it up to what is written here now, or deletes
      // it with the note here. Sending it again could make a second one.
      if ((entry && isUnanswered({ noteId: entry.noteId, synced: entry.synced })) || (step.send && step.send.id === null && group.some(wentOut))) {
        await drop(ids)
        const { error } = await db.from('trakt_sync_state').update({ notes_synced_at: null }).eq('user_id', userId)
        if (error) throw error
        result.deferred++
        continue
      }
      // The limit is reached: adding another note now would only be refused again.
      if (step.send && step.send.id === null && limitReached) throw new TraktError(420, NOTE_LIMIT)
      for (const id of step.deletes) {
        await del(`/notes/${id}`, token)
        if (entry?.noteId === id) await writeNoteLink(db, type, entry.entryId, null, null)
      }
      if (step.send && entry) {
        const id = await sendNote(db, token, type, tmdb, entry.entryId, step.send.id, step.send.text)
        // The title left the library meanwhile: its new note goes too.
        if (id !== null && !(await writeNoteLink(db, type, entry.entryId, id, step.send.text))) await del(`/notes/${id}`, token)
      }
      await drop(ids)
      result.sent++
      keys.push(key)
    } catch (e) {
      if (e instanceof TraktError && e.status === 401) throw e
      const message = noteFailureMessage(e)
      if (isNoteRefusal(e)) {
        if ((e as TraktError).status === 420) limitReached = true
        await drop(ids).catch(() => null)
        result.refused++
        result.warning = message
        keys.push(key) // not tried again in this run's comparison
        continue
      }
      const attempts = Number(group[0].attempts ?? 0) + 1
      await db.from('trakt_outbox').update({
        attempts, last_error: message,
        next_retry_at: new Date(Date.now() + Math.min(2 ** attempts, 60) * 60_000).toISOString(),
      }).in('id', ids)
      result.failed++
      result.error = message
    }
  }
  return { result, keys }
}

interface NoteSync {
  same: number; pulled: number; cleared: number; linked: number; sent: number; removed: number
  refused: number; conflicts: number; notInLibrary: number; left: number
  warning: string | null; complete: boolean
}
type NoteRun = NoteSync | { error: string; complete: false }

/**
 * The full note comparison (sync and import): Trakt's notes on movies and
 * shows vs personal_note, three-way through trakt_note_text (buildNotePlan).
 * Writes here first (no Trakt calls), then at most NOTE_SYNC_WRITES Trakt
 * writes; `complete` is false while some wait, so the next sync compares
 * again (notes_synced_at is only stamped when complete).
 */
async function syncNotes(db: Db, userId: string, token: Access, pending: Set<string>, deadline: number): Promise<NoteSync> {
  const { notes: trakt, short } = await readTraktNotes(token)
  const entries = await loadLocalNotes(db, userId)
  const plan = buildNotePlan(trakt, [...entries.values()].map(e => e.local), pending, short)
  const out: NoteSync = {
    same: plan.same, pulled: 0, cleared: 0, linked: 0, sent: 0, removed: 0, refused: 0,
    conflicts: plan.conflicts, notInLibrary: plan.notInLibrary, left: 0, warning: null, complete: !short.size,
  }
  if (plan.outage) {
    return { ...out, complete: false, warning: `Trakt answered no ${plan.outage} notes while several here are on Trakt — read as an outage, so no note was changed` }
  }
  const entryOf = (a: NoteAction) => entries.get(traktNoteKey(a.type, a.tmdb))!

  // 1. Here: Trakt's notes, links, stale links.
  await pool(plan.actions.filter(a => a.kind === 'pull' || a.kind === 'link' || a.kind === 'unlink'), 5, async a => {
    const e = entryOf(a)
    if (a.kind === 'pull') {
      // Only while the entry is as it was read: a note typed meanwhile wins (the outbox sends it).
      const q = db.from(NOTE_TABLE[a.type]).update({ personal_note: a.text, trakt_note_id: a.id, trakt_note_text: a.text }).eq('id', e.entryId)
      const { data, error } = await (e.updatedAt ? q.eq('updated_at', e.updatedAt) : q.is('updated_at', null)).select('id')
      if (error) throw error
      if ((data ?? []).length) { if (a.text === null) out.cleared++; else out.pulled++ }
    } else if (a.kind === 'link') {
      await writeNoteLink(db, a.type, e.entryId, a.id, a.text)
      out.linked++
    } else {
      await writeNoteLink(db, a.type, e.entryId, null, null)
    }
  })

  // 2. Trakt: the notes changed here (pushes and removals), a few per run.
  let writes = 0
  let limitReached = false
  let failure: string | null = null
  for (const a of plan.actions) {
    if (a.kind !== 'push' && a.kind !== 'remove') continue
    if (writes >= NOTE_SYNC_WRITES || Date.now() > deadline) { out.left++; continue }
    const e = entryOf(a)
    try {
      if (a.kind === 'remove') {
        writes++
        await del(`/notes/${a.id}`, token)
        await writeNoteLink(db, a.type, e.entryId, null, null)
        out.removed++
        continue
      }
      if (limitReached && a.id === null) { out.refused++; continue }
      writes++
      const id = await sendNote(db, token, a.type, a.tmdb, e.entryId, a.id, a.text)
      if (id !== null && !(await writeNoteLink(db, a.type, e.entryId, id, a.text))) await del(`/notes/${id}`, token)
      out.sent++
    } catch (err) {
      if (err instanceof TraktError && err.status === 401) throw err
      failure = noteFailureMessage(err)
      if (!isNoteRefusal(err)) { out.left++; continue }
      if ((err as TraktError).status === 420) limitReached = true
      out.refused++
    }
  }
  if (out.left) out.complete = false
  const replaced = plan.replaced
    ? `${plan.replaced} note${plan.replaced === 1 ? ' was' : 's were'} different here and on Trakt — Trakt’s text was kept (the replaced text is in Developer → Activity)`
    : null
  const cut = short.size ? 'Trakt’s list of notes stopped early — the notes it left out were kept, and the next sync reads it again' : null
  out.warning = [failure, replaced, cut].filter(Boolean).join(' · ') || null
  return out
}

// The edge function is stopped at 150 s; the whole request (the sign-in, drain,
// library, notes) stays under this — no call to an outside service starts after
// it or lasts past it — so the lock and the result are always written.
const RUN_BUDGET_MS = 130_000

/** The note comparison inside a sync or an import: a failure is reported, never fails the run (a 401 does: reconnect). */
async function runNotes(db: Db, userId: string, token: Access, pending: Set<string>, runStart: number): Promise<NoteRun> {
  try {
    return await syncNotes(db, userId, token, pending, Math.min(Date.now() + 30_000, runStart + RUN_BUDGET_MS))
  } catch (e) {
    if (e instanceof TraktError && e.status === 401) throw e
    return { error: noteFailureMessage(e), complete: false }
  }
}

/** Migration 136 is in (notes need its trigger), and when notes were last compared in full (null = never). */
async function notesState(db: Db, userId: string): Promise<{ ready: boolean; syncedAt: string | null }> {
  const { data, error } = await db.from('trakt_sync_state').select('notes_synced_at').eq('user_id', userId).maybeSingle()
  if (error) { if (missingColumn(error)) return { ready: false, syncedAt: null }; throw error }
  return { ready: true, syncedAt: ((data as AnyRec | null)?.notes_synced_at as string) ?? null }
}

const notesActivity = (o: AnyRec | null | undefined) => (((o?.notes as AnyRec | undefined)?.updated_at as string | undefined) ?? null)

/** The notes part of a run's result (last_result.notes; the Trakt card shows its warning). */
function notesResult(drain: NoteDrain | null | undefined, full: NoteRun | null | undefined) {
  if (!drain && !full) return null
  const f = full && !('error' in full) ? full : null
  return {
    sent: (drain?.sent ?? 0) + (f?.sent ?? 0) + (f?.removed ?? 0),
    fromTrakt: (f?.pulled ?? 0) + (f?.cleared ?? 0),
    refused: (drain?.refused ?? 0) + (f?.refused ?? 0),
    conflicts: f?.conflicts ?? 0,
    left: f?.left ?? 0,
    warning: f?.warning ?? drain?.warning ?? null,
    error: (full && 'error' in full ? full.error : null) ?? drain?.error ?? null,
  }
}

// ── Lock + stamps ────────────────────────────────────────────────────────────
const missingColumn = (e: unknown) => ['42703', 'PGRST204'].includes(String((e as AnyRec)?.code ?? ''))

/** One sync at a time per user (the cron and a Sync tap can meet); a lock older than 5 min is stale. */
async function takeLock(db: Db, userId: string): Promise<boolean> {
  await db.from('trakt_sync_state').upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true })
  const stale = new Date(Date.now() - 5 * 60_000).toISOString()
  const { data, error } = await db.from('trakt_sync_state').update({ sync_started_at: new Date().toISOString() })
    .eq('user_id', userId).or(`sync_started_at.is.null,sync_started_at.lt.${stale}`).select('user_id')
  if (error && missingColumn(error)) return true // before migration 117
  if (error) throw error
  return (data ?? []).length > 0
}

async function stamp(db: Db, userId: string, fields: AnyRec) {
  const row: AnyRec = { user_id: userId, updated_at: new Date().toISOString(), sync_started_at: null, ...fields }
  const { error } = await db.from('trakt_sync_state').upsert(row)
  if (error && missingColumn(error)) {
    // Before 117/124/136: the newer columns don't exist yet.
    const rest = { ...row }
    for (const k of ['sync_started_at', 'last_result', 'imported_at', 'notes_synced_at']) delete rest[k]
    const retry = await db.from('trakt_sync_state').upsert(rest)
    if (retry.error) throw retry.error
  } else if (error) throw error
}

/**
 * Whether the first import has finished (migration 124's imported_at). Before
 * 124, last_full_at stands in: until now only an import or a full Sync now
 * wrote it. The sync never runs before this — it mirrors Trakt as the truth.
 */
async function hasImported(db: Db, userId: string): Promise<boolean> {
  const { data, error } = await db.from('trakt_sync_state').select('imported_at').eq('user_id', userId).maybeSingle()
  if (error && missingColumn(error)) {
    const old = await db.from('trakt_sync_state').select('last_full_at').eq('user_id', userId).maybeSingle()
    if (old.error) throw old.error
    return !!(old.data as AnyRec | null)?.last_full_at
  }
  if (error) throw error
  return !!(data as AnyRec | null)?.imported_at
}

const NOT_IMPORTED = 'Trakt sync is off until the first import has finished: Settings → Subscriptions → Trakt → Preview import → Import now. (Your changes wait and are sent by the import.)'

// ── Favorites mirror (phase 5) ───────────────────────────────────────────────
// Trakt → app for is_favorite. Kept out of the pure plan: a favorite is one
// flag, and its outbox key (`fav:movie:<tmdb>`) never blocks the rest of the
// title's mirror. An empty answer while several are favorited here is treated
// as an outage, not as "unfavorite everything"; from a list that may not be
// whole no heart is taken away either.
async function mirrorFavorites(db: Db, userId: string, token: Access, pending: Set<string>) {
  const [films, shows] = await Promise.all([getList('/sync/favorites/movies', token), getList('/sync/favorites/shows', token)])
  const want = {
    movie: new Set(films.rows.map(r => Number(((r.movie as AnyRec)?.ids as AnyRec)?.tmdb)).filter(Boolean)),
    show: new Set(shows.rows.map(r => Number(((r.show as AnyRec)?.ids as AnyRec)?.tmdb)).filter(Boolean)),
  }
  const done = { added: 0, removed: 0, whole: films.whole && shows.whole }
  for (const type of ['movie', 'show'] as const) {
    const table = type === 'movie' ? 'user_movie_entries' : 'user_tv_entries'
    const join = type === 'movie' ? 'movie:movies(tmdb_id)' : 'tv_series:tv_series(tmdb_id)'
    const { data, error } = await db.from(table).select(`id, is_favorite, ${join}`).eq('user_id', userId)
    if (error) { if (missingColumn(error)) return done; throw error }
    const rows = (data ?? []) as AnyRec[]
    const tmdbOf = (r: AnyRec) => Number(((r.movie ?? r.tv_series) as AnyRec | null)?.tmdb_id)
    const favHere = rows.filter(r => r.is_favorite).length
    const skipRemovals = (want[type].size === 0 && favHere > 5) || !(type === 'movie' ? films : shows).whole
    const on: string[] = []
    const off: string[] = []
    for (const r of rows) {
      const tmdb = tmdbOf(r)
      if (!tmdb || pending.has(`fav:${type}:${tmdb}`)) continue
      const should = want[type].has(tmdb)
      if (should && !r.is_favorite) on.push(String(r.id))
      if (!should && r.is_favorite && !skipRemovals) off.push(String(r.id))
    }
    if (on.length) { const { error: e } = await db.from(table).update({ is_favorite: true }).in('id', on); if (e) throw e }
    if (off.length) { const { error: e } = await db.from(table).update({ is_favorite: false }).in('id', off); if (e) throw e }
    done.added += on.length
    done.removed += off.length
  }
  return done
}

// At the first import favorites are merged, never removed: the app's own go to
// Trakt (before anything is written here), and Trakt's are marked here after.
async function localFavorites(db: Db, userId: string): Promise<{ movie: Set<number>; show: Set<number> }> {
  const out = { movie: new Set<number>(), show: new Set<number>() }
  for (const type of ['movie', 'show'] as const) {
    const table = type === 'movie' ? 'user_movie_entries' : 'user_tv_entries'
    const join = type === 'movie' ? 'movie:movies(tmdb_id)' : 'tv_series:tv_series(tmdb_id)'
    const { data, error } = await db.from(table).select(`id, ${join}`).eq('user_id', userId).eq('is_favorite', true)
    if (error) { if (missingColumn(error)) return out; throw error }
    for (const r of (data ?? []) as AnyRec[]) {
      const tmdb = Number(((r.movie ?? r.tv_series) as AnyRec | null)?.tmdb_id)
      if (tmdb) out[type].add(tmdb)
    }
  }
  return out
}

async function pushFavorites(token: Access, mine: { movie: Set<number>; show: Set<number> }, snap: TraktSnapshot, pending: Set<string>) {
  const theirs = new Set(snap.favorites.map(f => `${f.item.type}:${f.item.ids.tmdb}`))
  const send = (type: 'movie' | 'show') => [...mine[type]].filter(id => !theirs.has(`${type}:${id}`) && !pending.has(`fav:${type}:${id}`))
  const movies = send('movie')
  const shows = send('show')
  let sent = 0
  try {
    for (const part of chunk([...movies.map(id => ['movies', id] as const), ...shows.map(id => ['shows', id] as const)], 100)) {
      const body: AnyRec = { movies: [], shows: [] }
      for (const [k, id] of part) (body[k] as AnyRec[]).push(tmdbIds(id))
      await post('/sync/favorites', token, body)
      sent += part.length
    }
  } catch (e) {
    // A free account's favorites allowance (420) must not block the whole import.
    if (e instanceof TraktError && e.status === 420) return { sent, warning: e.message }
    throw e
  }
  return { sent, warning: null as string | null }
}

async function markFavorites(db: Db, userId: string, snap: TraktSnapshot, pending: Set<string>) {
  let marked = 0
  for (const type of ['movie', 'show'] as const) {
    const want = new Set(snap.favorites.filter(f => f.item.type === type && f.item.ids.tmdb).map(f => f.item.ids.tmdb as number))
    if (!want.size) continue
    const table = type === 'movie' ? 'user_movie_entries' : 'user_tv_entries'
    const join = type === 'movie' ? 'movie:movies(tmdb_id)' : 'tv_series:tv_series(tmdb_id)'
    const { data, error } = await db.from(table).select(`id, is_favorite, ${join}`).eq('user_id', userId)
    if (error) { if (missingColumn(error)) return marked; throw error }
    const on = ((data ?? []) as AnyRec[]).filter(r => {
      const tmdb = Number(((r.movie ?? r.tv_series) as AnyRec | null)?.tmdb_id)
      return !r.is_favorite && want.has(tmdb) && !pending.has(`fav:${type}:${tmdb}`)
    }).map(r => String(r.id))
    for (const part of chunk(on, 200)) {
      const { error: e } = await db.from(table).update({ is_favorite: true }).in('id', part)
      if (e) throw e
    }
    marked += on.length
  }
  return marked
}

// ── Rotten Tomatoes / Metacritic / IMDb / Letterboxd via MDBList (phase 6) ────
// GET/POST https://api.mdblist.com/tmdb/{movie|show}[/{id}]?apikey=… (checked
// against the MDBList API blueprint, 30.09.2026): `ratings[]` of
// {source, value, score, votes, url}; `tomatoes` = Tomatometer, `metacritic` =
// Metascore, `imdb` value /10, `letterboxd` value /5. The audience score's
// source name is not in the blueprint — `popcorn` and `tomatoesaudience` are
// both seen in client code, so either is read. The batch POST takes ≤ 200 ids.
const MDBLIST_KEY = () => Deno.env.get('MDBLIST_API_KEY') ?? ''
const RATINGS_TTL_MS = 7 * 24 * 3600_000

interface Scores { rt_critics: number | null; rt_audience: number | null; metacritic: number | null; imdb_rating: number | null; letterboxd_rating: number | null; rt_url: string | null }

function parseScores(item: AnyRec): Scores {
  const list = (Array.isArray(item.ratings) ? item.ratings : []) as AnyRec[]
  const find = (...names: string[]) => list.find(r => names.includes(String(r.source)))
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const tomatoes = find('tomatoes')
  const url = typeof tomatoes?.url === 'string' && tomatoes.url.startsWith('/') ? `https://www.rottentomatoes.com${tomatoes.url}` : null
  return {
    rt_critics: num(tomatoes?.value),
    rt_audience: num(find('popcorn', 'tomatoesaudience', 'audience')?.value),
    metacritic: num(find('metacritic')?.value),
    imdb_rating: num(find('imdb')?.value),
    letterboxd_rating: num(find('letterboxd')?.value),
    rt_url: url,
  }
}

async function mdblist(type: 'movie' | 'show', ids: number[], until: number): Promise<Map<number, Scores>> {
  const out = new Map<number, Scores>()
  if (!MDBLIST_KEY() || ids.length === 0) return out
  for (const part of chunk(ids, 200)) {
    // A POST that only reads (the ids are too many for an address), so it may be asked twice.
    const answer = await callService(`https://api.mdblist.com/tmdb/${type}?apikey=${encodeURIComponent(MDBLIST_KEY())}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: part.map(String) }),
    }, { service: 'MDBList', limitMs: MDBLIST_CALL_MS, until, again: 'read' })
    if (answer.status === 429) throw new Error('MDBList daily limit reached — scores refresh tomorrow')
    if (answer.status === 401 || answer.status === 403) throw new Error('MDBList rejected MDBLIST_API_KEY')
    if (!answer.ok) throw serviceFailure(answer)
    const data = answer.json()
    // Without a title in it the scores here would be marked as asked for, and stay empty for a week.
    if (!data || typeof data !== 'object') throw unreadableAnswer('MDBList')
    for (const item of (Array.isArray(data) ? data : [data]) as AnyRec[]) {
      const tmdb = Number((item.ids as AnyRec)?.tmdb)
      if (tmdb) out.set(tmdb, parseScores(item))
    }
  }
  return out
}

/** Writes scores onto the catalogue row (movies / tv_series); newer columns fall back before migration 118. */
async function storeScores(db: Db, type: 'movie' | 'show', scores: Map<number, Scores>, asked: number[]) {
  const table = type === 'movie' ? 'movies' : 'tv_series'
  const now = new Date().toISOString()
  await pool(asked, 5, async tmdb => {
    const s = scores.get(tmdb)
    const patch: AnyRec = { ratings_fetched_at: now, ...(s ?? {}) }
    let { error } = await db.from(table).update(patch).eq('tmdb_id', tmdb)
    if (error && missingColumn(error)) {
      const { imdb_rating: _i, letterboxd_rating: _l, rt_url: _u, ...rest } = patch
      void _i; void _l; void _u
      ;({ error } = await db.from(table).update(rest).eq('tmdb_id', tmdb))
    }
    if (error) throw error
  })
}

/** Library titles whose scores are missing or older than a week; at most 200 of each per run. */
async function refreshLibraryScores(db: Db, userId: string, until: number) {
  if (!MDBLIST_KEY()) return { skipped: 'no_key' }
  const cutoff = new Date(Date.now() - RATINGS_TTL_MS).toISOString()
  const done: AnyRec = {}
  for (const type of ['movie', 'show'] as const) {
    const entries = type === 'movie' ? 'user_movie_entries' : 'user_tv_entries'
    const join = type === 'movie' ? 'c:movies!inner(tmdb_id, ratings_fetched_at)' : 'c:tv_series!inner(tmdb_id, ratings_fetched_at)'
    const { data, error } = await db.from(entries).select(join).eq('user_id', userId)
    if (error) throw error
    const ids = ((data ?? []) as AnyRec[]).map(r => r.c as AnyRec)
      .filter(c => !c.ratings_fetched_at || String(c.ratings_fetched_at) < cutoff)
      .map(c => Number(c.tmdb_id)).filter(Boolean).slice(0, 200)
    const scores = await mdblist(type, ids, until)
    await storeScores(db, type, scores, ids)
    done[type] = ids.length
  }
  return done
}

// ── Live reads: Continue watching, my calendar, personal lists ────────────────
const tmdbOfItem = (r: AnyRec, type: string) => Number(((r[type] as AnyRec)?.ids as AnyRec)?.tmdb) || null

async function readPlayback(token: Access) {
  // Every page (paged for everyone after 01.02.2027: discussion #1116).
  const rows = await getAll('/sync/playback', token)
  return (rows ?? []).map(r => {
    const isMovie = r.type === 'movie'
    const ep = (r.episode ?? {}) as AnyRec
    const show = (r.show ?? {}) as AnyRec
    return {
      id: r.id, progress: Number(r.progress) || 0, pausedAt: r.paused_at ?? null,
      type: isMovie ? 'movie' : 'episode',
      tmdb: isMovie ? tmdbOfItem(r, 'movie') : Number((show.ids as AnyRec)?.tmdb) || null,
      title: isMovie ? (r.movie as AnyRec)?.title ?? '' : show.title ?? '',
      season: isMovie ? null : ep.season ?? null, episode: isMovie ? null : ep.number ?? null,
      episodeTitle: isMovie ? null : ep.title ?? null,
    }
  })
}

async function readCalendar(token: Access) {
  const start = new Date().toISOString().slice(0, 10)
  const rows = (await get(`/calendars/my/shows/${start}/33`, token)).data
  if (!Array.isArray(rows)) throw unreadableAnswer('Trakt')
  return (rows as AnyRec[]).map(r => {
    const ep = (r.episode ?? {}) as AnyRec
    const show = (r.show ?? {}) as AnyRec
    return {
      firstAired: r.first_aired ?? null, season: ep.season ?? null, episode: ep.number ?? null,
      episodeTitle: ep.title ?? null, showTitle: show.title ?? '', tmdb: Number((show.ids as AnyRec)?.tmdb) || null,
    }
  })
}

const LIST_ID = /^[a-z0-9-]{1,120}$/i
const listPath = (id: unknown) => {
  const v = String(id ?? '')
  if (!LIST_ID.test(v)) throw new TraktError(400, 'Invalid list id')
  return `/users/me/lists/${encodeURIComponent(v)}`
}
const mapList = (l: AnyRec) => ({
  id: (l.ids as AnyRec)?.trakt ?? null, slug: (l.ids as AnyRec)?.slug ?? null, name: l.name ?? '',
  description: l.description ?? null, privacy: l.privacy ?? 'private', itemCount: Number(l.item_count) || 0,
  updatedAt: l.updated_at ?? null,
})
function listItemsBody(items: unknown): AnyRec {
  const list = (Array.isArray(items) ? items : []) as AnyRec[]
  const pick = (t: string) => list.filter(i => i.type === t && Number(i.tmdb) > 0).map(i => ({ ids: { tmdb: Number(i.tmdb) } }))
  return { movies: pick('movie'), shows: pick('show') }
}

async function readListItems(db: Db, token: Access, id: unknown) {
  const rows = await getAll(`${listPath(id)}/items/movie,show`, token)
  const items = rows.map(r => {
    const type = r.type === 'show' ? 'show' : 'movie'
    const media = (r[type] ?? {}) as AnyRec
    return { listItemId: r.id, rank: r.rank ?? null, type, tmdb: tmdbOfItem(r, type), title: media.title ?? '', year: media.year ?? null, listedAt: r.listed_at ?? null, posterPath: null as string | null }
  })
  // Posters from the catalogue where the title is already known; the app fetches the rest from TMDB.
  for (const type of ['movie', 'show'] as const) {
    const ids = items.filter(i => i.type === type && i.tmdb).map(i => i.tmdb as number)
    if (ids.length === 0) continue
    const { data } = await db.from(type === 'movie' ? 'movies' : 'tv_series').select('tmdb_id, poster_path').in('tmdb_id', ids)
    const byId = new Map(((data ?? []) as AnyRec[]).map(r => [Number(r.tmdb_id), (r.poster_path as string) ?? null]))
    for (const i of items) if (i.type === type && i.tmdb) i.posterPath = byId.get(i.tmdb) ?? null
  }
  return items
}


// ── The Queue (migration 207) ────────────────────────────────────────────────
// The Queue is one private Trakt list, known by its Trakt list id kept in
// trakt_queue_lists — written only here, and the database refuses to delete or
// change a row. It is never deleted (owner, 24.11.2026: "No deleting! Not from
// trakt not from db not from app"); a film leaves it once it has been watched.
const QUEUE_PROTECTED = 'The Queue can\'t be deleted — it is the list you watch from, here and on Trakt.'
const QUEUE_NOT_FILLED = 'The Queue is never filled by a rule'

/** Every Trakt list id ever marked as this account's Queue (207). Throws when they can't be read: callers refuse rather than guess. */
async function markedQueueIds(db: Db, userId: string): Promise<Set<number>> {
  const { data, error } = await db.from('trakt_queue_lists').select('trakt_list_id').eq('user_id', userId)
  if (error) throw new Error(`The Queue's mark could not be read: ${error.message}`)
  return new Set(((data ?? []) as AnyRec[]).map(r => Number(r.trakt_list_id)))
}

async function readMyLists(token: Access) {
  // Every page: Trakt's reference lists `page` and `limit` for this address, and an answer without paging headers is
  // one page (getAll), so the read is whole either way.
  return (await getAll('/users/me/lists', token)).map(mapList)
}

/** The account's Queue among `lists` and every list id ever marked as one; a "Queue" with no mark yet is marked now. Throws when the mark can't be read or written. */
async function queueOf(db: Db, userId: string, lists: { id: number | null; name: string }[]) {
  const marked = await markedQueueIds(db, userId)
  const pick = queueListOf(lists, marked)
  if (pick?.adopt) {
    const { error: e } = await db.from('trakt_queue_lists').upsert({ user_id: userId, trakt_list_id: pick.id }, { onConflict: 'user_id,trakt_list_id', ignoreDuplicates: true })
    if (e) throw new Error(`The Queue could not be marked: ${e.message}`)
    marked.add(pick.id)
  }
  return { id: pick?.id ?? null, marked }
}

/**
 * Takes every film that is Completed in the library out of the Queue
 * (traktQueue.ts, owner: "Completed movie should get out of the queue"),
 * through the same Trakt call as the app's own Remove. Every way a film is
 * watched (the app, Trakt, a scrobble) ends here as Completed, and every sync
 * runs this; the watch history is not touched. A rewatch is Watching (161), so it stays.
 */
async function sweepQueue(db: Db, userId: string, token: Access): Promise<{ removed: number }> {
  const { id } = await queueOf(db, userId, await readMyLists(token))
  if (!id) return { removed: 0 }
  const rows = await getAll(`${listPath(id)}/items/movie`, token)
  const items = rows.map(r => ({ tmdb: tmdbOfItem(r, 'movie') }))
  const ids = [...new Set(items.map(i => i.tmdb).filter((t): t is number => !!t))]
  if (!ids.length) return { removed: 0 }
  const { data: entries, error } = await db.from('user_movie_entries').select('status, movie:movies!inner(tmdb_id)').eq('user_id', userId).in('movie.tmdb_id', ids)
  if (error) throw error
  const status = new Map(((entries ?? []) as AnyRec[]).map(e => [Number((e.movie as AnyRec).tmdb_id), String(e.status)]))
  const done = queueMoviesCompleted(items, status)
  if (!done.length) return { removed: 0 }
  await post(`${listPath(id)}/items/remove`, token, listItemsBody(done.map(tmdb => ({ type: 'movie', tmdb }))))
  return { removed: done.length }
}

// ── Follows: franchise / studio / director / actor (migration 119) ───────────
// Once a day per follow (or on "Check now"): TMDB's titles for it; new ones
// become 'new_title' events (and go onto the linked Trakt list), and a new
// YouTube trailer on a recent or upcoming title becomes a 'trailer' event.
// The first check only records the baseline.
interface FollowTitle { id: number; title: string; poster: string | null; release: string | null }

// What counts as a new film is decided by followRules.ts (generated into the
// <trakt-shared> region): feature films only, and new by their OWN release
// date — never because TMDB listed an old film late (a late cameo credit, a
// keyword tagged onto an old film, a studio window shifting). That was the
// root cause of long-released films (Avengers: Endgame) showing as "new".
async function followTitles(kind: string, id: number, until: number): Promise<{ titles: FollowTitle[]; rawIds: number[] }> {
  const map = (r: AnyRec): FollowTitle => ({ id: Number(r.id), title: String(r.title ?? r.name ?? ''), poster: (r.poster_path as string) ?? null, release: (r.release_date as string) || null })
  let rows: AnyRec[]
  if (kind === 'collection') rows = tmdbRows(await tmdb(`/collection/${id}`, until), 'parts')
  else if (kind === 'company' || kind === 'keyword') {
    const by = kind === 'company' ? 'with_companies' : 'with_keywords'
    // Newest first, five pages (100 films) — enough to catch every new title
    // and trailer; the smart list itself reads the full list client-side.
    const pages = await Promise.all([1, 2, 3, 4, 5].map(page => tmdb('/discover/movie', until, {
      [by]: String(id), sort_by: 'primary_release_date.desc', page: String(page),
      without_genres: FOLLOW_NON_FEATURE_GENRES.join(','), include_adult: 'false', include_video: 'false',
      'primary_release_date.lte': new Date(Date.now() + 730 * 864e5).toISOString().slice(0, 10),
    })))
    rows = pages.flatMap(p => tmdbRows(p, 'results'))
  } else {
    rows = tmdbRows(await tmdb(`/person/${id}/movie_credits`, until), kind === 'director' ? 'crew' : 'cast')
  }
  const seen = new Map<number, FollowTitle>()
  for (const r of rows) if (isFollowFeature(r as FollowCandidate, kind)) seen.set(Number(r.id), map(r))
  return { titles: [...seen.values()], rawIds: [...new Set(rows.map(r => Number(r.id)).filter(Number.isFinite))] }
}

async function trailerKeys(movieId: number, until: number): Promise<string[]> {
  const v = await tmdb(`/movie/${movieId}/videos`, until)
  return tmdbRows(v, 'results').filter(x => isFollowTrailer(x as { site?: string; type?: string; official?: boolean; key?: string })).map(x => String(x.key))
}

async function checkFollows(db: Db, userId: string, token: Access | null, force: boolean, until: number) {
  if (!TMDB_TOKEN()) return { skipped: 'no_tmdb_key' }
  const { data, error } = await db.from('media_follows').select('*').eq('user_id', userId)
  if (error) { if (['42P01', 'PGRST205'].includes(String(error.code))) return { skipped: 'no_table' }; throw error }
  const due = ((data ?? []) as AnyRec[])
    .filter(f => force || !f.last_checked_at || Date.now() - Date.parse(String(f.last_checked_at)) > 20 * 3600_000)
    // Never-checked follows first, so a new follow always gets its baseline.
    .sort((x, y) => String(x.last_checked_at ?? '').localeCompare(String(y.last_checked_at ?? '')))
  const out = { checked: 0, newTitles: 0, trailers: 0, cleared: 0, listAdded: 0, listWaiting: 0 }
  const today = new Date().toISOString().slice(0, 10)
  // A rule linked to the Queue never fills it (207): its films are skipped, the rule's own check goes on.
  const queueIds = due.length ? await markedQueueIds(db, userId) : new Set<number>()
  for (const f of due.slice(0, 15)) {
    const { titles, rawIds } = await followTitles(String(f.kind), Number(f.tmdb_id), until)
    const known = new Set<number>((f.known_ids as number[]) ?? [])
    const baseline = known.size === 0 && !f.last_checked_at
    // Films TMDB lists for the first time. They go onto the linked list
    // (it holds the follow's whole filmography), but only the ones new by
    // their own date — and not a short or a cancelled film — become events.
    const fresh = baseline ? [] : titles.filter(t => !known.has(t.id))
    const events: AnyRec[] = []
    for (const t of fresh.filter(t => isNewByDate(t.release, today)).slice(0, 20)) {
      const d = await tmdbTitle('movie', t.id, until).catch(() => null)
      if (followDetailsReject(d as { runtime?: number; status?: string } | null)) continue
      events.push({ user_id: userId, follow_id: f.id, kind: 'new_title', tmdb_id: t.id, title: t.title, poster_path: t.poster, release_date: t.release })
    }
    const newTitleCount = events.length
    const keysBefore = new Set<string>((f.trailer_keys as string[]) ?? [])
    // Trailers only for films that are themselves new: coming, or out in the last 30 days.
    const watch = titles.filter(t => isNewByDate(t.release, today))
      .sort((x, y) => String(y.release ?? '9999').localeCompare(String(x.release ?? '9999'))).slice(0, 8)
    const keys = new Set(keysBefore)
    for (const t of watch) {
      for (const k of await trailerKeys(t.id, until)) {
        if (keys.has(k)) continue
        keys.add(k)
        if (!baseline) events.push({ user_id: userId, follow_id: f.id, kind: 'trailer', tmdb_id: t.id, title: t.title, poster_path: t.poster, release_date: t.release, video_key: k })
      }
    }
    if (events.length) { const { error: e } = await db.from('media_follow_events').insert(events); if (e) throw e }
    // Earlier events the rule now rejects leave What's new: a title no longer
    // listed as a feature film (a documentary, a cameo, a stub), or one that
    // was not new on the day it was reported. Skipped when TMDB listed nothing,
    // so a bad answer never empties the feed.
    if (!baseline && titles.length) {
      const keep = new Set(titles.map(t => t.id))
      const { data: old, error: oe } = await db.from('media_follow_events').select('id, tmdb_id, release_date, created_at').eq('user_id', userId).eq('follow_id', f.id)
      if (oe) throw oe
      const drop = ((old ?? []) as AnyRec[])
        .filter(e => !keep.has(Number(e.tmdb_id)) || !isShowableFollowEvent({ release_date: (e.release_date as string) ?? null, created_at: String(e.created_at) }))
        .map(e => String(e.id))
      if (drop.length) {
        const { error: de } = await db.from('media_follow_events').delete().in('id', drop)
        if (de) throw de
        out.cleared += drop.length
      }
    }
    const list = await fillFollowList(f, fresh, titles, token, today, queueIds)
    const checkedAt = new Date().toISOString()
    // Every id TMDB listed, kept or not, so a film reclassified later is never "new".
    const fields: AnyRec = { known_ids: [...new Set([...known, ...rawIds])], trailer_keys: [...keys], last_checked_at: checkedAt }
    // What the linked list has not taken yet waits for the next check (136).
    const listFields = { pending_list_ids: list.pending, list_error: list.pending.length ? list.error : null, list_error_at: list.pending.length ? checkedAt : null }
    let { error: ue } = await db.from('media_follows').update({ ...fields, ...listFields }).eq('id', f.id)
    if (ue && missingColumn(ue)) ({ error: ue } = await db.from('media_follows').update(fields).eq('id', f.id)) // before 136
    if (ue) throw ue
    out.checked++; out.newTitles += newTitleCount; out.trailers += events.length - newTitleCount
    out.listAdded += list.added; out.listWaiting += list.pending.length
  }
  return out
}

/**
 * Sends a follow's new films — and the ones still waiting — to its linked
 * Trakt list (it holds the follow's whole filmography). A film is done only
 * when Trakt took it: a refused or failed add (Trakt's 420 account limit, an
 * error, no Trakt sign-in at hand) leaves it in `pending` with the reason,
 * and the next check sends it again (followRules.ts).
 */
async function fillFollowList(f: AnyRec, fresh: FollowTitle[], titles: FollowTitle[], token: Access | null, today: string, queueIds: ReadonlySet<number>) {
  const listId = Number(f.trakt_list_id) || null
  // Not on Trakt yet: "Put on Trakt" fills the whole list when it is made.
  if (!listId) return { added: 0, pending: [] as number[], error: null as string | null }
  if (queueIds.has(listId)) return { added: 0, pending: [] as number[], error: QUEUE_NOT_FILLED }
  const before = Array.isArray(f.pending_list_ids) ? (f.pending_list_ids as unknown[]).map(Number) : []
  const ids = followListToSend(before, fresh.map(t => t.id), titles.length ? new Set(titles.map(t => t.id)) : null)
  if (!ids.length) return { added: 0, pending: [] as number[], error: null as string | null }
  const stillNew = new Set(titles.filter(t => isNewByDate(t.release, today)).map(t => t.id))
  const attempt: FollowListAttempt = { ids, accepted: 0, notFound: [] }
  let error: string | null = null
  if (!token) error = 'Trakt was not signed in at the check'
  else {
    for (const part of chunk(ids, 100)) {
      try {
        const res = await post(`/users/me/lists/${listId}/items`, token, { movies: part.map(id => ({ ids: { tmdb: id } })) })
        attempt.accepted += part.length
        const missing = (((res.not_found as AnyRec | undefined)?.movies ?? []) as AnyRec[])
        attempt.notFound.push(...missing.map(m => Number((m.ids as AnyRec | undefined)?.tmdb)).filter(n => Number.isSafeInteger(n) && n > 0))
      } catch (e) {
        error = e instanceof TraktError && e.status === 404
          ? 'Its Trakt list was not found — put it on Trakt again from the Lists page'
          : e instanceof Error ? e.message : String(e)
        break
      }
    }
  }
  const pending = followListPending(attempt, stillNew)
  if (!error && pending.length) error = `Trakt doesn’t know ${pending.length === 1 ? 'this new film' : 'these new films'} yet`
  return { added: Math.max(0, attempt.accepted - attempt.notFound.length), pending, error }
}

// ── What waits for the owner's OK ────────────────────────────────────────────
/** What a run leaves in last_result about it (its ids never leave the server: forCard). */
interface Waiting { heldBack: number; held: Held[]; question: string | null; keptHere: KeptIds[]; short: HeldKind[]; readAgain: boolean }

/** The mark of the question these removals ask: the same ids, the same question. null when there is nothing a yes could
 *  answer (a list that stopped early only waits for a whole one). */
async function questionOf(held: readonly Held[]): Promise<string | null> {
  const asked = [...askedAbout(held.filter(h => h.count > 0))].map(([what, ids]) => `${what}:${[...ids].sort().join()}`).sort()
  if (!asked.length) return null
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(asked.join('\n'))))
  return [...digest.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** What the last import left for the next one, in its words. A sync carries it on; a finished import has none. An import
 *  from before 26.12.2026 holds them as `stoppedEarly` alone. */
function leftByImport(result: unknown): string | undefined {
  const r = result as { importLeft?: string; stoppedEarly?: string } | null | undefined
  return r?.importLeft ?? r?.stoppedEarly
}

/** A run's result as the browser gets it: the numbers and the question's mark, not the ids. */
function forCard(result: unknown): unknown {
  const r = result as AnyRec | null
  if (!r || !Array.isArray(r.held)) return result
  return {
    ...r, held: (r.held as Held[]).map(({ what, why, count }) => ({ what, why, count })),
    keptHere: ((r.keptHere ?? []) as KeptIds[]).reduce((n, k) => n + k.ids.length, 0),
  }
}

// ── The two runs ─────────────────────────────────────────────────────────────
const summary = ({ sentKeys: _k, ...rest }: Awaited<ReturnType<typeof drainOutbox>>) => { void _k; return rest }

async function pendingKeys(db: Db, userId: string, sentKeys: string[]): Promise<Set<string>> {
  const { data: waiting, error } = await db.from('trakt_outbox').select('item_key').eq('user_id', userId)
  if (error) throw error
  // Items just sent count as pending for this run too: Trakt may not show a
  // write in the same second, and the mirror must never undo it.
  return new Set<string>([...((waiting ?? []) as AnyRec[]).map(r => String(r.item_key)), ...sentKeys])
}

/** The waiting items whose only rows are single-play removes waiting for Trakt's play ids (linkOnlyKeys). */
async function removeOnlyKeys(db: Db, userId: string, sentKeys: string[]): Promise<Set<string>> {
  const { data, error } = await db.from('trakt_outbox').select('op, item_key').eq('user_id', userId)
  if (error) throw error
  return linkOnlyKeys(((data ?? []) as AnyRec[]).map(r => ({ op: String(r.op), item_key: String(r.item_key) })), sentKeys)
}

/** A Queue sweep never fails a sync — except a lost sign-in, which every step reports the same way. */
function queueFailure(e: unknown): { error: string } {
  if (e instanceof TraktError && e.status === 401) throw e
  return { error: e instanceof Error ? e.message : String(e) }
}

async function runSync(db: Db, userId: string, token: Access, username: string | null, opts: { full?: boolean; yes?: string | null }) {
  const runStart = token.until - RUN_BUDGET_MS
  const deadline = runStart + 90_000
  const { data: state } = await db.from('trakt_sync_state').select('last_activities, last_result, history_synced_at, history_cursor, history_held_back').eq('user_id', userId).maybeSingle()
  // The owner's picks (200), read first: a play removal for a matched title needs them, and a changed set is a reason to pull.
  const picks = await loadManualMatches(db, userId)
  const fingerprint = matchesFingerprint(picks)
  const storedFp = await storedPickFingerprint(db, userId)
  const picksChanged = storedFp.supported && storedFp.value !== fingerprint
  // Until the watches have been linked to Trakt's plays once, a remove without
  // a play id waits (149): it must never be matched against placeholders.
  const linked = !!(state as AnyRec | null)?.history_synced_at
  const drained = await drainOutbox(db, userId, token, deadline, linked, picks)
  const lastActivities = await readLastActivities(token)
  const prev = ((state as AnyRec | null)?.last_activities ?? null) as AnyRec | null
  // What the last run left waiting for the owner's OK. It stands until a run reads Trakt again and counts it afresh — a
  // run right after one that met an empty list, or one that stopped early (`readAgain`), does so by itself: an outage's
  // question goes away with the outage. (A result from before 24.12.2026 has no ids: read again, so it can be answered.)
  const before = ((state as AnyRec | null)?.last_result ?? {}) as Partial<Waiting>
  const again = before.readAgain === true || (Number(before.heldBack) > 0 && !before.held?.every(h => Array.isArray(h.ids)))
  // What was asked about waits until it is answered, what was kept stays kept. The owner's yes counts for the question it
  // was given to, and only while that is still the question.
  const asked = askedAbout(before.held), kept = keptIds(before.keptHere)
  const approved = opts.yes && opts.yes === before.question ? asked : new Map<HeldKind, Set<string>>()
  // Never read per play yet (the first run after migration 149, or a new
  // connection), or a whole-history read still under way: pull now.
  const historyDue = !linked || (state as AnyRec | null)?.history_cursor != null
  // Scores never fail a sync: MDBList being down or out of quota is only noted.
  const scores = await refreshLibraryScores(db, userId, token.until).catch(e => ({ error: e instanceof Error ? e.message : String(e) }))
  const follows = await checkFollows(db, userId, token, false, token.until).catch(e => ({ error: e instanceof Error ? e.message : String(e) }))
  const activity = lastActivitiesChange(prev, lastActivities)
  // Notes (136): compared in full when they changed on Trakt, on Sync now, or never yet.
  const ns = await notesState(db, userId)
  const notesDue = ns.ready && (!!opts.full || activity.reset || !ns.syncedAt || notesActivity(prev) !== notesActivity(lastActivities))
  if (!opts.full && !opts.yes && !activity.changed && !historyDue && !picksChanged && !again) {
    const notes = notesDue ? await runNotes(db, userId, token, await pendingKeys(db, userId, drained.sentKeys), runStart) : null
    const queue = await sweepQueue(db, userId, token).catch(queueFailure)
    const waits: Waiting = { heldBack: Number(before.heldBack) || 0, held: before.held ?? [], question: before.question ?? null, keptHere: before.keptHere ?? [], short: before.short ?? [], readAgain: false }
    return { pulled: false, drained: summary(drained), applied: null, kept: 0, unmatched: null, ...waits, lastActivities, scores, follows, notes, queue }
  }
  // A watched-progress reset on Trakt re-checks every show, like Sync now.
  const full = !!opts.full || activity.reset

  const snap = await snapshot(token, username) as unknown as TraktSnapshot
  // The owner's picks for items Trakt has no TMDB id for (200): filled in before any plan reads the ids.
  const manual = applyManualMatches(snap, picks)
  const matches = manual.used
  const local = await loadLocal(db, userId)
  const pending = await pendingKeys(db, userId, drained.sentKeys)
  // A full sync (Sync now) re-checks Completed vs Watching for every show with
  // episodes; the timed one only for shows whose episodes changed.
  const needInfo = full ? showsNeedingInfo(snap, local.lib) : showsNeedingInfoForSync(snap, local.lib, pending)
  const { info, details } = await showInfo(needInfo, token.until)
  const { plan, held, kept: keptHere } = holdBack(buildSyncPlan(snap, local.lib, info, pending, kept.get('shows')), local.lib, snap, { approved, asked, kept })
  const { done: applied, unadded } = await applyWrites(db, userId, local, plan, details, token.until)
  await backfillIds(db, plan.ids)
  const unmatched = await recordUnmatched(db, userId, snap, unadded, manual.clashKeys)
  // Every play with its own date (149) — after the entries exist; a failure is reported, the rest stands.
  const linkOnly = await removeOnlyKeys(db, userId, drained.sentKeys)
  const { result: watches, held: heldWatches, kept: keptWatches, lost } = await syncWatches(db, userId, token, snap, local.lib, pending, { full, approved: approved.get('watches'), asked: asked.get('watches'), kept: kept.get('watches'), deadline: runStart + 100_000, linkOnly, matches }).catch((e): Omit<WatchRun, 'result'> & { result: { error: string; heldBack: number } } => {
    if (e instanceof TraktError && e.status === 401) throw e
    const earlier = (before.held ?? []).filter(h => h.what === 'watches')
    return { result: { error: e instanceof Error ? e.message : String((e as AnyRec)?.message ?? e), heldBack: heldTotal(earlier) }, held: earlier, kept: [...kept.get('watches') ?? []], lost: false }
  })
  if (keptWatches.length) keptHere.push({ what: 'watches', ids: keptWatches })
  held.push(...heldWatches)
  const favChanged = full || again || (prev?.favorites as AnyRec | undefined)?.updated_at !== (lastActivities?.favorites as AnyRec | undefined)?.updated_at
  const favorites = favChanged ? await mirrorFavorites(db, userId, token, pending) : null
  // A title that just came in from Trakt may already have a note there.
  const added = plan.movies.some(m => !local.movieEntry.has(m.tmdbId)) || plan.shows.some(s => !local.showEntry.has(s.tmdbId))
  const notes = notesDue || (ns.ready && added) ? await runNotes(db, userId, token, pending, runStart) : null
  // After the watches came in: a film watched on Trakt leaves the Queue in the same run (207).
  const queue = await sweepQueue(db, userId, token).catch(queueFailure)
  const readAgain = held.some(h => h.why !== 'many' || h.more) || favorites?.whole === false || lost
  const waits: Waiting = { heldBack: heldTotal(held), held, question: await questionOf(held), keptHere, short: snap.short ?? [], readAgain }
  // The pick set this run used: the next run pulls again only when it changes (200).
  await storePickFingerprint(db, userId, fingerprint)
  return { pulled: true, drained: summary(drained), applied, watches, favorites, ...waits, kept: plan.kept.length, unmatched, lastActivities, scores, follows, notes, queue }
}

/** Titles by their own names, a few of them ("Film 1, Film 2 and 3 more"). */
function titleNames(lib: LocalLibrary, keys: string[]): string {
  const names = new Map<string, string>([...lib.movies.map(m => [`movie:${m.tmdbId}`, m.title] as const), ...lib.shows.map(x => [`show:${x.tmdbId}`, x.title] as const)])
  return `${keys.slice(0, 5).map(k => names.get(k) || 'a title').join(', ')}${keys.length > 5 ? ` and ${keys.length - 5} more` : ''}`
}

/** How many reads of Trakt the import spends on looking titles up: Trakt allows 500 in 5 minutes, and the rest of the run
 *  reads too. */
const LOOKUP_CALLS = 300

/**
 * What the first import would send as new plays, without the ones Trakt has already. A film or episode only here is one
 * Trakt's list lacks; when that list may not be whole (`short`), Trakt may hold it all the same, and sending it would
 * make a second play that stays there. So each of those titles is looked up by its own history first. Not sent: the plays
 * of a title whose own history is cut (`cut`, named), and of the titles there was no room for (`later`; the next import
 * looks at those first, `first`). They are only here, so they are kept (`notSent`): no later sync may take them for removed.
 */
async function withoutPlaysOnTrakt(db: Db, token: Access, push: PushPlan, short: HeldKind[], opts: { picks: Map<string, number>; first: ReadonlyMap<HeldKind, ReadonlySet<string>>; deadline: number }) {
  const films = short.includes('films') ? [...new Set(push.history.movies.map(m => m.tmdb))] : []
  const shows = short.includes('shows') ? [...new Set(push.history.episodes.map(e => e.tmdb))] : []
  const waited = new Set([...(opts.first.get('films') ?? [])].map(id => `movie:${id}`).concat([...(opts.first.get('shows') ?? [])].map(id => `show:${id.split(':')[0]}`)))
  const titles = [...films.map(tmdb => ({ type: 'movie' as const, tmdb })), ...shows.map(tmdb => ({ type: 'show' as const, tmdb }))].map(t => ({ ...t, key: `${t.type}:${t.tmdb}` }))
    .sort((a, b) => Number(waited.has(b.key)) - Number(waited.has(a.key)))
  const theirs = new Set<string>(), cut = new Set<string>(), later = new Set<string>()
  let calls = 0, busy = false
  await pool(titles, 5, async t => {
    if (busy || calls >= LOOKUP_CALLS || Date.now() > opts.deadline) { later.add(t.key); return }
    try {
      const trakt = await traktIdOf(db, token, t.type, t.tmdb, () => { calls++ })
      if (!trakt) return // Trakt does not know the title: it holds no play of it
      calls++
      const { plays, whole } = await readHistory(`/sync/history/${t.type === 'movie' ? 'movies' : 'shows'}/${trakt}`, token, opts.picks)
      for (const p of plays) theirs.add(p.key)
      if (!whole) cut.add(t.key)
    } catch (e) {
      if (!(e instanceof TraktError)) throw e
      if (e.status === 404) return
      if (e.status !== 429) throw e
      busy = true // Trakt asks for a pause longer than one worth waiting for: the rest is the next import's
      later.add(t.key)
    }
  })
  const unsure = (key: string) => cut.has(key) || later.has(key)
  const lacks = { movies: push.history.movies.filter(m => !theirs.has(watchKey.movie(m.tmdb))), episodes: push.history.episodes.filter(e => !theirs.has(watchKey.episode(e.tmdb, e.season, e.episode))) }
  push.history.movies = lacks.movies.filter(m => !unsure(`movie:${m.tmdb}`))
  push.history.episodes = lacks.episodes.filter(e => !unsure(`show:${e.tmdb}`))
  const notSent: KeptIds[] = [
    { what: 'films' as const, ids: [...new Set(lacks.movies.filter(m => unsure(`movie:${m.tmdb}`)).map(m => String(m.tmdb)))] },
    { what: 'shows' as const, ids: [...new Set(lacks.episodes.filter(e => unsure(`show:${e.tmdb}`)).map(e => `${e.tmdb}:${e.season}:${e.episode}`))] },
  ].filter(k => k.ids.length > 0)
  return { lookedUp: titles.length - later.size, cut, later: later.size, notSent }
}

/**
 * The first import. Order matters:
 *   1. the outbox is sent (a change waiting there must not be pushed twice);
 *   2. Trakt and the library are read, and items still waiting are left out;
 *   3. the app-only facts (and favorites) go to Trakt FIRST — if Trakt refuses
 *      anything, the run stops before writing here and is not marked done, so
 *      the sync (which treats Trakt as the truth) never starts on half a push;
 *   4. Trakt → library, Trakt's favorites marked here, ids, unmatched;
 *   5. notes (136), both ways: three-way, so no note is lost even when this
 *      step is cut short — the next sync compares them again.
 * Only a run that got through 1–4 stamps imported_at (by the caller).
 */
async function runImport(db: Db, userId: string, token: Access, username: string | null) {
  const runStart = token.until - RUN_BUDGET_MS
  // Without TMDB the import can't add new titles or tell a finished show from one in progress.
  if (!TMDB_TOKEN()) throw new Error(TMDB_TOKEN_MISSING)
  const { data: state } = await db.from('trakt_sync_state').select('history_synced_at, last_result').eq('user_id', userId).maybeSingle()
  const picks = await loadManualMatches(db, userId)
  const drained = await drainOutbox(db, userId, token, Date.now() + 45_000, !!(state as AnyRec | null)?.history_synced_at, picks)
  const snap = await snapshot(token, username) as unknown as TraktSnapshot
  // The owner's picks for items Trakt has no TMDB id for (200): filled in before any plan reads the ids.
  const manual = applyManualMatches(snap, picks)
  const matches = manual.used
  // With each watch's own date: the import sends the app-only ones at their dates.
  const local = await loadLocal(db, userId, true)
  const pending = await pendingKeys(db, userId, drained.sentKeys)
  const { info, details } = await showInfo(showsNeedingInfo(snap, local.lib), token.until)
  const plan = buildImportPlan(snap, local.lib, info, pending)
  const looked = await withoutPlaysOnTrakt(db, token, plan.push, snap.short ?? [], { picks, first: keptIds((((state as AnyRec | null)?.last_result ?? {}) as Partial<Waiting>).keptHere), deadline: runStart + 80_000 })
  const mine = await localFavorites(db, userId)

  const sent = pushCount(plan.push)
  const tally = await push(token, plan.push)
  const fav = await pushFavorites(token, mine, snap, pending)

  const { done: applied, unadded } = await applyWrites(db, userId, local, plan, details, token.until)
  // Every play with its own date (149): the whole history, once the entries exist.
  // A failure here is reported; the next sync reads the history again (no stamp).
  const { result: watches, held } = await syncWatches(db, userId, token, snap, local.lib, pending, { full: true, deadline: runStart + 100_000, linkOnly: await removeOnlyKeys(db, userId, drained.sentKeys), matches }).catch((e): { result: { error: string }; held: Held[] } => {
    if (e instanceof TraktError && e.status === 401) throw e
    return { result: { error: e instanceof Error ? e.message : String((e as AnyRec)?.message ?? e) }, held: [] }
  })
  const favoritesMarked = await markFavorites(db, userId, snap, pending)
  await backfillIds(db, plan.ids)
  const unmatched = await recordUnmatched(db, userId, snap, unadded, manual.clashKeys)
  // Notes (136): the app's notes Trakt lacks go to Trakt, Trakt's come in —
  // after the library is written, so a note can land on a title just added.
  // A note refused (note limit) or not sent yet never fails the import.
  const notes = (await notesState(db, userId)).ready ? await runNotes(db, userId, token, pending, runStart) : null
  await storePickFingerprint(db, userId, matchesFingerprint(picks))
  const lastActivities = await readLastActivities(token)
  return {
    applied, sent, tally, unmatched, drained: summary(drained), watches, lookedUp: looked.lookedUp,
    // What it left for the next import, on purpose: nothing failed.
    early: [
      looked.cut.size && `Trakt’s own list of plays stopped early for ${titleNames(local.lib, [...looked.cut])}, so those plays were not sent: they could end up there twice`,
      looked.later && `${looked.later} title${looked.later === 1 ? '' : 's'} that may be on Trakt already could not be looked up yet, so their plays were not sent: import again in a few minutes to go on`,
    ].filter((x): x is string => !!x),
    waits: { heldBack: heldTotal(held), held, question: await questionOf(held), keptHere: looked.notSent, short: snap.short ?? [], readAgain: held.some(h => h.why === 'short') } satisfies Waiting,
    favorites: { sent: fav.sent, marked: favoritesMarked, warning: fav.warning }, notes, lastActivities,
  }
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

// 212: the service refused the stored sign-in — a notice under the bell (and a push, as the owner chose). The database
// builds it from the service code alone (no text, no URL) and writes at most one a day while an unread one is there.
// Best effort: a failure here never changes the answer.
async function notifySignInFailed(db: Db, userId: string): Promise<void> {
  const { error } = await db.rpc('notify_service_problem', { p_user: userId, p_service: 'trakt' })
  if (error) console.error(`trakt-api: the sign-in notice was not written (${error.code ?? 'error'})`)
}

/** The stored sign-in of one user (trakt_tokens), null when there is none. */
async function storedTokens(db: Db, userId: string): Promise<AnyRec | null> {
  const { data, error } = await db.from('trakt_tokens').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data as AnyRec | null
}

const msLeft = (tok: AnyRec) => new Date(String(tok.expires_at)).getTime() - Date.now()

/**
 * The access token to use now, renewed when less than 10 minutes remain. A refresh token works once, so the renewal is
 * asked once and its answer saved firmly. "Connect again" only when Trakt says the grant is gone and no other request
 * renewed it a moment ago (the app opens several Trakt reads at once: the second to renew is refused with the token the
 * first one used up).
 */
async function usableToken(db: Db, userId: string, tok: AnyRec): Promise<string> {
  if (msLeft(tok) >= 10 * 60_000) return String(tok.access_token)
  let t: AnyRec
  try {
    t = await oauth('/oauth/token', {
      refresh_token: tok.refresh_token, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(),
      redirect_uri: REDIRECTS[0], grant_type: 'refresh_token',
    })
  } catch (e) {
    // The app's own client id or secret is wrong: signing in again would not help.
    if (e instanceof TraktError && /invalid_client/.test(e.detail?.body ?? '')) {
      throw new TraktError(502, 'Trakt refused this app\'s client id or secret (TRAKT_CLIENT_ID / TRAKT_CLIENT_SECRET) — the sign-in is kept', e.detail)
    }
    // auth.trakt.tv answers a refresh token it no longer knows with 400
    // invalid_grant ("session not found"): the grant is gone, the same as
    // a 401 — the app must be connected again.
    const gone = e instanceof TraktError && (e.status === 401 || (e.status === 400 && /invalid_grant/.test(e.detail?.body ?? '')))
    if (!gone) throw e
    const renewed = await renewedMeanwhile(String(tok.refresh_token), () => storedTokens(db, userId), now => now.refresh_token !== tok.refresh_token && msLeft(now) > 60_000)
    if (renewed) return String(renewed.access_token)
    throw new TraktError(401, REAUTH_MESSAGE, (e as TraktError).detail)
  }
  const accessToken = typeof t.access_token === 'string' ? t.access_token : ''
  if (!accessToken) throw unreadableAnswer('Trakt')
  const problem = await saveFirmly(() => db.from('trakt_tokens').update({
    access_token: accessToken,
    refresh_token: String(t.refresh_token ?? tok.refresh_token),
    expires_at: new Date(Date.now() + (Number(t.expires_in) || 86400) * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('user_id', userId))
  if (problem) {
    console.error(`trakt-api: the renewed sign-in could not be saved (${(problem as AnyRec).code ?? 'error'}); the stored one no longer works`)
    throw new Error('Trakt renewed the sign-in, but it could not be saved here — if the next sync asks for it, connect Trakt again in Settings → Subscriptions')
  }
  return accessToken
}

Deno.serve(async (req: Request) => {
  // Everything this request asks of an outside service ends by then.
  const until = Date.now() + RUN_BUDGET_MS
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const url = Deno.env.get('SUPABASE_URL')!
  const key = serviceKey()
  const supabase = createClient(url, key)

  let body: { action?: Action; code?: string; redirectUri?: string; state?: string; full?: boolean; yes?: unknown; question?: unknown
    mediaType?: string; tmdbId?: number; listId?: string | number; name?: string; description?: string; items?: unknown
    rank?: unknown; id?: unknown } = {}
  try { body = await req.json() } catch { /* empty */ }

  // Who is calling: the cron (secret → the single user, sync only) or a signed-in browser.
  let userId: string
  let fromCron = false
  const cronSecret = Deno.env.get('TRAKT_SYNC_SECRET')
  const sentSecret = req.headers.get('x-sync-secret')
  if (sentSecret) {
    if (!cronSecret || !(await sameSecret(sentSecret, cronSecret))) return json({ error: 'Invalid sync secret' }, 401)
    const owner = Deno.env.get('HEVY_USER_ID')
    if (!owner) return json({ error: 'HEVY_USER_ID is not set' }, 500)
    userId = owner
    fromCron = true
    body.action = 'sync'
  } else {
    const authHeader = req.headers.get('authorization')
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401)
    const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''))
    if (authError || !user) return json({ error: 'Invalid token' }, 401)
    if (!(await isAppUser(user.id))) return json({ error: 'forbidden' }, 403)
    userId = user.id
  }
  const { action } = body

  // Scores for one title (MDBList — needs no Trakt connection). Stored on the
  // catalogue row when the title is in the library; returned either way.
  if (action === 'ratings') {
    try {
      const type = body.mediaType === 'tv' || body.mediaType === 'show' ? 'show' : 'movie'
      const tmdb = Number(body.tmdbId)
      if (!Number.isInteger(tmdb) || tmdb <= 0) return json({ error: 'tmdbId required' }, 400)
      if (!MDBLIST_KEY()) return json({ error: 'not_configured' }, 200)
      const scores = await mdblist(type, [tmdb], until)
      await storeScores(createClient(url, key, { global: { headers: { 'x-trakt-sync': '1' } } }), type, scores, [tmdb])
      return json({ scores: scores.get(tmdb) ?? null })
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 502)
    }
  }

  // "Check now" for follows — needs TMDB, not Trakt (a linked list is only
  // filled when a valid Trakt token is on file).
  if (action === 'follows_check') {
    try {
      const { data: t } = await supabase.from('trakt_tokens').select('access_token, expires_at').eq('user_id', userId).maybeSingle()
      const tokenOk = t && new Date(String((t as AnyRec).expires_at)).getTime() > Date.now() + 60_000 ? { bearer: String((t as AnyRec).access_token), until } : null
      return json({ result: await checkFollows(supabase, userId, tokenOk, true, until) })
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 502)
    }
  }

  if (!CLIENT_ID() || !CLIENT_SECRET()) return json({ error: 'not_configured' }, 200)

  try {
    if (action === 'authorize_url') {
      const redirectUri = body.redirectUri ?? ''
      if (!REDIRECTS.includes(redirectUri)) return json({ error: 'redirect_not_allowed' }, 400)
      const url = `${AUTHORIZE}?response_type=code&client_id=${encodeURIComponent(CLIENT_ID())}`
        + `&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(body.state ?? '')}`
      return json({ url })
    }

    if (action === 'connect') {
      const redirectUri = body.redirectUri ?? ''
      if (!body.code) return json({ error: 'code required' }, 400)
      if (!REDIRECTS.includes(redirectUri)) return json({ error: 'redirect_not_allowed' }, 400)
      const t = await oauth('/oauth/token', {
        code: body.code, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(),
        redirect_uri: redirectUri, grant_type: 'authorization_code',
      }).catch((e: unknown) => {
        // A refused code (or client id) while connecting is no lost sign-in: it is said, with no "sign in again" notice.
        if (e instanceof TraktError && e.status === 401) throw new TraktError(502, 'Trakt did not take this sign-in (HTTP 401) — press Connect again', e.detail)
        throw e
      })
      const accessToken = String(t.access_token ?? '')
      if (!accessToken || typeof t.refresh_token !== 'string' || !t.refresh_token) throw unreadableAnswer('Trakt')
      let username: string | null = null
      try {
        const s = (await get('/users/settings', { bearer: accessToken, until })).data as AnyRec
        username = ((s.user as AnyRec)?.username as string) ?? null
      } catch { /* the name is only shown on the card */ }
      const expiresAt = new Date(Date.now() + (Number(t.expires_in) || 86400) * 1000).toISOString()
      // The code is used up: the save is repeated until it lands.
      const problem = await saveFirmly(() => supabase.from('trakt_tokens').upsert({
        user_id: userId, access_token: accessToken, refresh_token: t.refresh_token,
        expires_at: expiresAt, username, connected_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }))
      if (problem) throw new Error('Trakt took the sign-in, but it could not be saved here — connect again')
      // A reconnect over a dead sign-in: the card's "connect again" note goes.
      await supabase.from('trakt_sync_state').update({ last_error: null }).eq('user_id', userId).eq('last_error', REAUTH_MESSAGE)
      return json({ connected: true, username })
    }

    const tok = await storedTokens(supabase, userId)

    if (action === 'status') {
      const { data: state } = await supabase.from('trakt_sync_state').select('*').eq('user_id', userId).maybeSingle()
      const st = (state ?? {}) as AnyRec
      const { count } = await supabase.from('trakt_outbox').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      return json({
        connected: !!tok,
        username: tok?.username ?? null,
        connectedAt: tok?.connected_at ?? null,
        lastSyncAt: st.last_sync_at ?? null,
        lastError: st.last_error ?? null,
        // The last word is an import's that only stopped early; a run that failed after it has left its own error.
        importStopped: !!st.last_error && st.last_error === (st.last_result as AnyRec | null)?.stoppedEarly,
        // What the import left for the next one: said until that one has run, also after syncs that went well.
        importLeft: leftByImport(st.last_result) ?? null,
        needsReconnect: st.last_error === REAUTH_MESSAGE,
        lastResult: forCard(st.last_result ?? null),
        // The first import has finished (sync runs only after it); before migration 124, last_full_at.
        imported: 'imported_at' in st ? !!st.imported_at : !!st.last_full_at,
        pending: count ?? 0,
        stuck: count ? await stuckChanges(supabase, userId) : null,
        syncing: !!st.sync_started_at && Date.now() - new Date(String(st.sync_started_at)).getTime() < 5 * 60_000,
        // Trakt's whole history has been read since 149 (or the last connect): placeholders no longer wait.
        historyLinked: !!st.history_synced_at,
        // TMDB's read token is set and shaped right (never the token itself): the card warns when it is not.
        tmdbToken: !!TMDB_TOKEN(),
      })
    }

    if (action === 'disconnect') {
      if (tok) {
        // Revoke on Trakt first; a failed revoke still removes our copy.
        await oauth('/oauth/revoke', { token: tok.access_token, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET() }).catch(() => null)
        // Note links belong to this Trakt account (136): a new connection —
        // maybe another account — compares every note again. Done before the
        // token goes, so a failure here can simply be retried.
        for (const table of Object.values(NOTE_TABLE)) {
          const cleared = await supabase.from(table).update({ trakt_note_id: null, trakt_note_text: null }).eq('user_id', userId)
            .or('trakt_note_id.not.is.null,trakt_note_text.not.is.null') // a note sent and never answered has only its text
          if (cleared.error && !missingColumn(cleared.error)) throw cleared.error
        }
        await supabase.from('trakt_sync_state').update({ notes_synced_at: null }).eq('user_id', userId) // fails harmlessly before 136
        // Play links belong to this Trakt account too (149): a new connection reads the whole history and links them again.
        // Through the sync's client: only a sync write may change a watch's Trakt link.
        const syncDb = createClient(url, key, { global: { headers: { 'x-trakt-sync': '1' } } })
        const unlinked = await syncDb.from('media_watches').update({ trakt_history_id: null }).eq('user_id', userId).not('trakt_history_id', 'is', null)
        if (unlinked.error && !['42P01', 'PGRST205'].includes(String(unlinked.error.code))) throw unlinked.error
        await supabase.from('trakt_sync_state').update({ history_synced_at: null }).eq('user_id', userId)
        const { error } = await supabase.from('trakt_tokens').delete().eq('user_id', userId)
        if (error) throw error
        // Changes queued for this connection would be stale on the next one.
        await supabase.from('trakt_outbox').delete().eq('user_id', userId)
        // A new connection (maybe another Trakt account) starts with an import again.
        await supabase.from('trakt_sync_state').update({ imported_at: null, last_activities: null }).eq('user_id', userId)
      }
      return json({ connected: false })
    }

    // Keep: the owner's other answer. What the question names is remembered as kept, and no sync takes it away or asks about
    // it again. Nothing goes to Trakt. Only for the question that is there now; under the sync's lock, whose result holds it.
    if (action === 'held_keep') {
      if (!(await takeLock(supabase, userId))) return json({ busy: true })
      const { data, error } = await supabase.from('trakt_sync_state').select('last_result').eq('user_id', userId).maybeSingle()
      const last = ((data as AnyRec | null)?.last_result ?? {}) as Partial<Waiting>
      const same = !error && typeof body.question === 'string' && !!last.question && last.question === body.question
      if (same) {
        const { held, kept } = keepHeld(last.held ?? [], last.keptHere ?? [])
        const waits: Partial<Waiting> = { heldBack: heldTotal(held), held, question: await questionOf(held), keptHere: kept, readAgain: last.readAgain === true || held.some(h => !!h.more) }
        await stamp(supabase, userId, { last_result: { ...last, ...waits }, history_held_back: heldTotal(held.filter(h => h.what === 'watches')) })
      } else await stamp(supabase, userId, {})
      if (error) throw error
      return json({ kept: same })
    }

    if (!tok) return json(fromCron ? { skipped: 'not_connected' } : { error: 'not_connected' }, fromCron ? 200 : 400)

    const accessToken: Access = { bearer: await usableToken(supabase, userId, tok), until }
    const username = (tok.username as string) ?? null

    if (action === 'snapshot') {
      const snap = await snapshot(accessToken, username)
      // The picks are applied here too, so the preview counts what the sync will do.
      applyManualMatches(snap as unknown as TraktSnapshot, await loadManualMatches(supabase, userId))
      // The preview's notes (the sync reads them only when they changed).
      const notes = await readTraktNotes(accessToken).then(n => n.notes, e => {
        snap.warnings.push(`Notes could not be read: ${noteFailureMessage(e)}.`)
        return null
      })
      return json({ ...snap, notes })
    }

    if (action === 'playback') return json({ items: await readPlayback(accessToken) })
    // DELETE /sync/playback/{id} (API blueprint, "Remove a playback item"):
    // 204 = removed; a 404 means it is already gone, which is the same result.
    if (action === 'playback_remove') {
      const id = Number(body.id)
      if (!Number.isSafeInteger(id) || id <= 0) return json({ error: 'id required' }, 400)
      await del(`/sync/playback/${id}`, accessToken)
      return json({ ok: true })
    }
    if (action === 'calendar') return json({ items: await readCalendar(accessToken) })
    if (action === 'lists') {
      const lists = await readMyLists(accessToken)
      // The Queue is flagged by its marked id (207); if the mark can't be read, by its name.
      const queueId = await queueOf(supabase, userId, lists).then(q => q.id, () => queueListOf(lists, new Set())?.id ?? null)
      return json({ lists: lists.map(l => ({ ...l, queue: l.id !== null && l.id === queueId })) })
    }
    if (action === 'list_items') return json({ items: await readListItems(supabase, accessToken, body.listId) })
    if (action === 'list_create') {
      const name = String(body.name ?? '').trim().slice(0, 100)
      if (!name) return json({ error: 'name required' }, 400)
      // The name "Queue" belongs to the Queue (207): only "+ Queue" (`queue: true`) makes it, and
      // asking again answers the one there is. A list or a ✦ rule by that name is refused.
      if (isQueueName(name) && body.queue !== true) return json({ error: QUEUE_NAME_TAKEN, code: 'queue_name' }, 409)
      if (isQueueName(name)) {
        const lists = await readMyLists(accessToken)
        const q = (await queueOf(supabase, userId, lists)).id
        const there = lists.find(l => l.id === q)
        if (there) return json({ list: { ...there, queue: true } })
      }
      // Trakt makes a second list of one name without a word, so a list whose answer never came is not asked for again
      // blindly: the error says to look first.
      const l = await post('/users/me/lists', accessToken, {
        name, description: String(body.description ?? '').slice(0, 500) || undefined, privacy: 'private', sort_by: 'rank', sort_how: 'asc',
      }).catch((e: unknown) => {
        if (!(e instanceof ServiceError && e.maybeDone) && !(e instanceof TraktError && e.status >= 500)) throw e
        throw new Error('Trakt may have made this list, but its answer did not arrive — open Lists again and look for it before making it a second time')
      })
      const list = mapList(l)
      // A new Queue is marked at once, so it is protected from its first minute.
      if (isQueueName(name)) {
        const q = await queueOf(supabase, userId, [...(await readMyLists(accessToken)).filter(x => x.id !== list.id), list])
        return json({ list: { ...list, queue: q.id === list.id } })
      }
      return json({ list })
    }
    // Never the Queue (207): checked by its Trakt id against every mark, after a
    // "Queue" with no mark yet is marked; a failed read refuses (nothing deleted).
    if (action === 'list_delete') {
      const listId = strictListId(body.listId)
      if (listId === null) return json({ error: 'listId required' }, 400)
      const lists = await readMyLists(accessToken)
      // Only one of the account's own lists, by the id Trakt gives it.
      if (!lists.some(l => l.id === listId)) return json({ error: 'list not found', code: 'list_not_found' }, 404)
      const q = await queueOf(supabase, userId, lists)
      if (listId === q.id || q.marked.has(listId)) return json({ error: QUEUE_PROTECTED, code: 'queue_protected' }, 403)
      await del(listPath(listId), accessToken)
      return json({ deleted: true })
    }
    // POST /users/{id}/lists/{list_id}/items/reorder with every list item id in
    // the new order (API blueprint, "Reorder List Items"). Used by the Queue.
    if (action === 'list_reorder') {
      const rank = (Array.isArray(body.rank) ? body.rank : []).map(Number).filter(n => Number.isInteger(n) && n > 0)
      if (!rank.length) return json({ error: 'rank required' }, 400)
      const res = await post(`${listPath(body.listId)}/items/reorder`, accessToken, { rank })
      return json({ updated: (res as AnyRec)?.updated ?? null, skipped: (res as AnyRec)?.skipped_ids ?? [] })
    }
    // A ✦ rule's fill (`fill: true`) never goes into the Queue (207).
    if (action === 'list_add' && body.fill === true) {
      const listId = strictListId(body.listId)
      if (listId === null) return json({ error: 'listId required' }, 400)
      if ((await markedQueueIds(supabase, userId)).has(listId)) return json({ error: QUEUE_NOT_FILLED, code: 'queue_protected' }, 403)
    }
    if (action === 'list_add' || action === 'list_remove') {
      const res = await post(`${listPath(body.listId)}/items${action === 'list_remove' ? '/remove' : ''}`, accessToken, listItemsBody(body.items))
      return json({ result: res, notFound: notFoundCount(res) })
    }

    if (action === 'import' || action === 'sync') {
      // Library writes carry x-trakt-sync so the outbox triggers skip them.
      const db = createClient(url, key, { global: { headers: { 'x-trakt-sync': '1' } } })
      // The sync mirrors Trakt as the truth: before the first import it would
      // wipe ratings, dropped states and everything only the app holds.
      if (action === 'sync' && !(await hasImported(db, userId))) {
        if (fromCron) return json({ skipped: 'not_imported' })
        await db.from('trakt_sync_state').update({ last_error: NOT_IMPORTED }).eq('user_id', userId)
        return json({ error: NOT_IMPORTED, code: 'not_imported' }, 409)
      }
      if (!(await takeLock(db, userId))) return json({ busy: true })
      const now = new Date().toISOString()
      try {
        if (action === 'import') {
          const r = await runImport(db, userId, accessToken, username)
          const notes = notesResult(r.drained.notes, r.notes)
          const result = { kind: 'import', at: now, applied: r.applied, sent: r.sent, tally: r.tally, unmatched: r.unmatched, drained: r.drained, watches: r.watches, favorites: r.favorites, notes, ...r.waits, lookedUp: r.lookedUp }
          const problems = [...r.early, r.favorites.warning && `Favorites not all sent: ${r.favorites.warning}`, r.watches.error && `Watch dates: ${r.watches.error}`, notes?.error && `Notes: ${notes.error}`].filter(Boolean)
          const said = problems.length ? problems.join(' · ') : null
          // The mark of an import that only stopped early: what it says is then no failure (`status`).
          const stopped = r.early.length > 0 && r.early.length === problems.length && !r.drained.error
          const marked = { ...result, ...(stopped ? { stoppedEarly: said } : {}), ...(r.early.length ? { importLeft: r.early.join(' · ') } : {}) }
          await stamp(db, userId, {
            last_sync_at: now, last_full_at: now, imported_at: now, last_activities: r.lastActivities,
            // An unfinished comparison clears the stamp, so the next sync compares again.
            ...(r.notes ? { notes_synced_at: r.notes.complete ? now : null } : {}),
            last_error: said, last_result: marked,
          })
          return json(forCard(marked))
        }
        const { data: before } = await db.from('trakt_sync_state').select('last_result').eq('user_id', userId).maybeSingle()
        const importLeft = leftByImport(before?.last_result)
        const r = await runSync(db, userId, accessToken, username, { full: body.full, yes: typeof body.yes === 'string' ? body.yes : null })
        const notes = notesResult(r.drained.notes, r.notes)
        const watches = 'watches' in r ? r.watches : null
        const result = { kind: 'sync', at: now, pulled: r.pulled, drained: r.drained, applied: r.applied ?? null, watches, heldBack: r.heldBack, held: r.held, question: r.question, keptHere: r.keptHere, short: r.short, readAgain: r.readAgain, kept: r.kept ?? 0, unmatched: r.unmatched ?? null, notes, queue: r.queue, ...(importLeft ? { importLeft } : {}) }
        const problems = [
          r.drained.error && `Sending to Trakt failed: ${r.drained.error}`,
          r.drained.dropped && `${r.drained.dropped} removed watch${r.drained.dropped === 1 ? '' : 'es'} could not be matched to one Trakt play in ${WAIT_FOR_IDS_DAYS} days and ${r.drained.dropped === 1 ? 'was' : 'were'} not removed there — Trakt may still have ${r.drained.dropped === 1 ? 'that play' : 'those plays'}`,
          watches?.error && `Watch dates: ${watches.error}`, notes?.error && `Notes: ${notes.error}`,
          'error' in r.queue && `Queue: ${r.queue.error}`,
        ].filter(Boolean)
        await stamp(db, userId, {
          last_sync_at: now, ...(body.full ? { last_full_at: now } : {}), last_activities: r.lastActivities,
          ...(r.notes ? { notes_synced_at: r.notes.complete ? now : null } : {}),
          last_error: problems.length ? problems.join(' · ') : null, last_result: result,
        })
        return json(forCard(result))
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        await stamp(db, userId, { last_error: message }).catch(() => null)
        throw e
      }
    }

    return json({ error: `Unknown action: ${action}` }, 400)
  } catch (err) {
    const status = err instanceof TraktError ? err.status : err instanceof ServiceError ? 502 : 500
    // A revoked/expired grant: the user must reconnect. The card shows the
    // last error, so a cron run that hits this says so there too.
    if (status === 401) {
      await stamp(supabase, userId, { last_error: REAUTH_MESSAGE }).catch(() => null)
      await notifySignInFailed(supabase, userId)
      return json({ error: 'reauth_required' }, 200)
    }
    const message = err instanceof Error ? err.message : String(err)
    // `detail` is what the app's "Copy details" puts in the report: the Trakt
    // path, its status and the first 300 characters it answered (never a token).
    const detail = err instanceof TraktError ? err.detail ?? null : err instanceof ServiceError ? { service: err.service, kind: err.kind, status: err.status } : { stack: err instanceof Error ? String(err.stack ?? '').split('\n').slice(0, 4).join(' | ') : null }
    return json({ error: message, action, detail }, status >= 400 && status < 600 ? status : 500)
  }
})
