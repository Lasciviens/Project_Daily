// psn-api — proxies the PlayStation Network via the community-maintained
// `psn-api` npm package (github.com/achievements-app/psn-api). Sony has NO
// official public API for this (see the Games Feature Detail research note
// in docs/features/games.md) — this is reverse-engineered and can break without notice.
//
// UNVERIFIED AGAINST A REAL ACCOUNT — this session has no PSN credentials
// to test against. Every remote call is wrapped defensively; if the
// library's exact return shape has drifted from what's read below, expect
// clear errors surfaced to the client rather than a silent wrong answer,
// but this genuinely needs a live pass with a real npsso once deployed.
//
// Auth model (npsso → access/refresh tokens): the user pastes an npsso
// obtained from a real browser login (my.playstation.com → the ssocookie
// endpoint) into the app once; this function exchanges it and stores the
// resulting tokens in `psn_tokens` (migration 091), refreshing the access
// token (~1h) from the refresh token on later calls without re-touching the
// npsso (~60d) every time. Sony added a reCAPTCHA to the login flow that
// blocks a *fully scripted* npsso mint — the human still has to paste a
// fresh npsso periodically (see docs/features/games.md); nothing here works around that.
//
// `verify_jwt` stays ON — every action needs the caller's user id (to scope
// psn_tokens), resolved via `supabase.auth.getUser` on the request's own
// JWT, the same pattern `calendar-oauth` already uses. The service-role
// client is what actually reads/writes psn_tokens (RLS is defense-in-depth,
// not the access path here).
//
// TWO ID SYSTEMS, and they do not interchange: `npTitleId` (CUSA…/PPSA…)
// identifies a store SKU and is what the played/purchased-games calls use;
// `npCommunicationId` (NPWR…) identifies a trophy set and is what every
// trophy call uses. `title_map` is the ONLY bridge between them and Sony
// caps it at 5 titles per request — which is exactly why the client bridges
// ONE game lazily when its detail modal opens rather than mapping a whole
// library up front.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.1'
import {
  exchangeNpssoForAccessCode,
  exchangeAccessCodeForAuthTokens,
  exchangeRefreshTokenForAuthTokens,
  getProfileFromAccountId,
  getUserRegion,
  getUserTitles,
  getUserPlayedGames,
  getPurchasedGames,
  getUserTrophyProfileSummary,
  getUserTrophiesForSpecificTitle,
  getTitleTrophies,
  getUserTrophiesEarnedForTitle,
  getTitleTrophyGroups,
  getUserTrophyGroupEarningsForTitle,
} from 'npm:psn-api@2.18.1'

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

// ── Sony's calls, with a limit ────────────────────────────────────────────────
// The package makes every request itself with the global `fetch`, takes no signal, never looks at the HTTP status and
// reads any JSON as an answer. So the global `fetch` is wrapped for Sony's own hosts only: the shared limit and
// plain-word errors apply to each of its calls, and a busy or broken Sony throws instead of reaching the package as a
// token answer without a token — which reads as "sign in again". Everything else (the database) goes on untouched.
const SONY_HOSTS = ['ca.account.sony.com', 'm.np.playstation.com', 'web.np.playstation.com', 'us-prof.np.community.playstation.net']
const SONY_READ_MS = 15_000
// Sony swaps the refresh token when it renews: asked once, waited for longer.
const SONY_SIGN_IN_MS = 30_000
// The platform stops a run at 150 s; a list of pages stops asking before that.
const RUN_MS = 100_000

const plainFetch = globalThis.fetch.bind(globalThis)

function isSony(input: RequestInfo | URL): boolean {
  try { return SONY_HOSTS.includes(new URL(input instanceof Request ? input.url : String(input)).hostname) } catch { return false }
}

async function sonyFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const signIn = new URL(url).hostname === 'ca.account.sony.com'
  // The sign-in's requests carry the refresh token: they follow no redirect (the package reads the authorize step's by hand).
  // The package's POSTs outside the sign-in only read (a search); its GETs are tried once more on a failure.
  const answer = await callService(url, signIn ? { redirect: 'error', ...init } : init, {
    service: 'PlayStation', limitMs: signIn ? SONY_SIGN_IN_MS : SONY_READ_MS, again: signIn ? 'never' : 'read', fetch: plainFetch,
  })
  if (answer.status === 429 || answer.status >= 500) throw serviceFailure(answer)
  // Everything but the authorize step (a redirect with the code in it) answers JSON, a refusal too; a page that isn't
  // JSON would reach the package as a SyntaxError quoting it.
  const redirect = answer.status >= 300 && answer.status < 400
  if (!redirect && !/\/oauth\/authorize\b/.test(url)) answer.json()
  const headers = new Headers()
  for (const name of ['content-type', 'location']) { const v = answer.headers.get(name); if (v) headers.set(name, v) }
  return new Response(answer.bytes.byteLength && !redirect ? answer.bytes : null, { status: answer.status, headers })
}

globalThis.fetch = (input, init) => (isSony(input) ? sonyFetch(input instanceof Request ? input.url : String(input), init) : plainFetch(input, init))

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// Sony reports an expired/revoked session as HTTP **200** with an error
// envelope in the body:
//
//   {"error":{"referenceId":"…","code":2241164,"message":"Expired token"}}
//
// Nothing throws, so every `.catch(() => null)` below stays silent and the
// envelope is handed to the client as if it were real data. Observed live
// (2026-09-25): `profile` returned `{profile:null, summary:{error:{…}}}`,
// the web app's `summary &&` guard passed on the truthy envelope, and
// reading `summary.earnedTrophies.platinum` crashed the whole tab into its
// ErrorBoundary -- "Cannot read properties of undefined (reading
// 'platinum')" instead of "your PlayStation session expired".
//
// This is the single most common PSN failure by design: Sony's reCAPTCHA
// blocks a scripted npsso mint, so the human MUST re-paste one periodically.
// The one predictable failure mode has to be a clear message, not a crash.
// Sony's ssocookie endpoint answers with the whole object, not a bare token:
//
//   {"npsso":"…","expires_in":5183980}
//
// Asking the user to pick the value out from between the quotes was one
// manual step too many on the action they have to repeat every couple of
// months -- and it threw away `expires_in`, the one date they can actually
// act on. Accept either form: paste the whole response, or just the token.
// Mirrors parseNpssoPaste in src/features/games/api/psnTokenLifetime.ts
// (Deno can't import it) — change both together. Accepts Sony's raw JSON,
// the pretty/"key: value" copy a browser JSON viewer produces, and a bare
// token (the one form that carries no expiry).
function parseNpssoInput(raw: string): { npsso: string; expiresIn: number | null } {
  const text = String(raw ?? '').trim()
  if (!text) return { npsso: '', expiresIn: null }
  const key = /["']?npsso["']?\s*[:=\t ]\s*["']?([A-Za-z0-9_-]+)/i.exec(text)
  if (key) {
    const exp = /["']?expires_in["']?\s*[:=\t ]\s*["']?(\d+)/i.exec(text)
    const secs = exp ? Number(exp[1]) : NaN
    return { npsso: key[1], expiresIn: Number.isFinite(secs) && secs > 0 ? secs : null }
  }
  return { npsso: text.replace(/^["']+|["']+$/g, ''), expiresIn: null }
}

function sonyError(v: unknown): { code?: number; message?: string } | null {
  const e = (v as AnyRec)?.error
  if (!e || typeof e !== 'object') return null
  if (typeof e.message !== 'string' && typeof e.code !== 'number') return null
  return { code: e.code, message: e.message }
}

// Sony's auth-family codes are not documented anywhere stable, so this keys
// on the message text as well and errs toward "re-authenticate": telling the
// user to reconnect when the real fault was something else costs one paste;
// the opposite silently hands broken data to the UI.
const REAUTH_RE = /expired|invalid.*token|unauthor|not.*authenticated|access denied/i
function isReauth(err: { code?: number; message?: string }): boolean {
  return REAUTH_RE.test(err.message ?? '') || err.code === 2241164
}

// A refused sign-in tells the owner through the bell (212/214): a service code only — the database builds the notice,
// at most one a day, and a fresh sign-in written to psn_tokens settles it. Best effort: never changes the answer.
async function notifySignInFailed(db: SupabaseClient, userId: string): Promise<void> {
  const { error } = await db.rpc('notify_service_problem', { p_user: userId, p_service: 'psn' })
  if (error) console.error(`psn-api: the sign-in notice was not written (${error.code ?? 'error'})`)
}

/** A list inside Sony's answer; an answer without it is a failure in plain words, never an empty library. Sony's own
 *  error envelope keeps its meaning: an ended session is caught below as "sign in again". */
function listOf(answer: unknown, key: string): AnyRec[] {
  const err = sonyError(answer)
  if (err && isReauth(err)) throw new Error(`Session expired (${err.message ?? err.code})`)
  const list = (answer as AnyRec | null)?.[key]
  if (!Array.isArray(list)) throw unreadableAnswer('PlayStation')
  return list
}

/** The earned half of a trophy list may be missing (a title never started); Sony being down is not "nothing earned". */
const noneUnlessDown = (e: unknown): null => { if (isPassing(e)) throw e; return null }

type Action =
  | 'connect' | 'status' | 'disconnect' | 'profile'
  | 'games' | 'played_games' | 'purchased_games'
  | 'title_map' | 'title_trophies' | 'trophy_groups'

// deno-lint-ignore no-explicit-any
type AnyRec = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- loose outside JSON, read field by field all through this function

// Sony's own hard caps, not ours: played-games pages at 200, the
// npTitleId→npCommunicationId bridge at 5 per request (a 6th 400s).
const PLAYED_PAGE = 200
const PLAYED_MAX_PAGES = 4
// getPurchasedGames is the one call whose page size is NOT documented: the
// library defaults to 24 and Sony publishes no maximum, so a large `size`
// is a guess that would fail the WHOLE call (and silently cost every PS Plus
// badge) if rejected. Stay close to the known-good default and page more
// times instead — same ~800-title ceiling, no guessed limit.
const PURCHASED_PAGE = 50
const PURCHASED_MAX_PAGES = 16
const TITLE_MAP_CHUNK = 5

Deno.serve(async (req: Request) => {
  const until = Date.now() + RUN_MS
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  const authHeader = req.headers.get('authorization')
  if (!authHeader) return json({ error: 'Missing authorization header' }, 401)

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''))
  if (authError || !user) return json({ error: 'Invalid token' }, 401)
  if (!(await isAppUser(user.id))) return json({ error: 'forbidden' }, 403)
  const userId = user.id

  let body: {
    action?: Action; npsso?: string
    npTitleIds?: string[]; npCommunicationId?: string; npServiceName?: string
  } = {}
  try { body = await req.json() } catch { /* empty */ }
  const { action } = body

  try {
    if (action === 'connect') {
      const parsed = parseNpssoInput(body.npsso ?? '')
      if (!parsed.npsso) return json({ error: 'npsso required' }, 400)
      const accessCode = await exchangeNpssoForAccessCode(parsed.npsso)
      const authorization = await exchangeAccessCodeForAuthTokens(accessCode)
      const expiresAt = new Date(Date.now() + (authorization.expiresIn ?? 3600) * 1000).toISOString()
      let npssoExpiresAt = parsed.expiresIn
        ? new Date(Date.now() + parsed.expiresIn * 1000).toISOString()
        : null
      // Re-pasting the SAME cookie bare (e.g. from the renew form) must not
      // wipe the expiry an earlier full paste recorded — it is still that
      // cookie's deadline. A different cookie with no expiry stays unknown.
      if (!npssoExpiresAt) {
        const { data: prev } = await supabase.from('psn_tokens').select('*').eq('user_id', userId).maybeSingle()
        const p = prev as AnyRec | null
        if (p?.npsso === parsed.npsso && p?.npsso_expires_at) npssoExpiresAt = p.npsso_expires_at as string
      }

      const row: AnyRec = {
        user_id: userId,
        npsso: parsed.npsso,
        access_token: authorization.accessToken,
        refresh_token: authorization.refreshToken,
        access_token_expires_at: expiresAt,
        connected_at: new Date().toISOString(),
        npsso_expires_at: npssoExpiresAt,
      }
      if (typeof row.access_token !== 'string' || !row.access_token || typeof row.refresh_token !== 'string' || !row.refresh_token) {
        return json({ error: 'PlayStation did not take this npsso — copy a fresh one and try again' })
      }
      const problem = await saveFirmly(async () => {
        const saved = await supabase.from('psn_tokens').upsert(row)
        // Pre-migration-safe, the convention this repo already uses for a new
        // column (recipes.fiber_g, tasks.start_date): retry once without it so
        // connecting still works before migration 101 is applied.
        if (saved.error && (saved.error.code === '42703' || saved.error.code === 'PGRST204')) {
          delete row.npsso_expires_at
          return await supabase.from('psn_tokens').upsert(row)
        }
        return saved
      })
      if (problem) throw new Error('PlayStation took the sign-in, but it could not be saved here — connect again')
      return json({ connected: true, expiresAt, npssoExpiresAt })
    }

    if (action === 'disconnect') {
      const { error } = await supabase.from('psn_tokens').delete().eq('user_id', userId)
      if (error) throw error
      return json({ connected: false })
    }

    // `*` rather than a column list so this keeps working both before and
    // after migration 101 adds npsso_expires_at. A database that didn't
    // answer is not "not connected".
    const storedRow = async (): Promise<AnyRec | null> => {
      const { data, error } = await supabase.from('psn_tokens').select('*').eq('user_id', userId).maybeSingle()
      if (error) throw new Error('The stored PlayStation sign-in could not be read — try again in a moment')
      return data as AnyRec | null
    }
    const row = await storedRow()

    if (action === 'status') {
      return json({
        connected: !!row,
        connectedAt: row?.connected_at ?? null,
        expiresAt: row?.access_token_expires_at ?? null,
        // The npsso's OWN expiry — the only date a human can act on. The
        // access-token expiry above is refreshed automatically and means
        // nothing to them.
        npssoExpiresAt: (row as AnyRec | null)?.npsso_expires_at ?? null,
      })
    }

    if (!row) return json({ error: 'not_connected' }, 400)

    // Refresh the access token if it's expired or about to be (5min margin).
    const msLeft = (r: AnyRec) => (r.access_token_expires_at ? new Date(r.access_token_expires_at as string).getTime() : 0) - Date.now()
    let accessToken = row.access_token as string
    if (!accessToken || msLeft(row) < 5 * 60 * 1000) {
      const refreshed = await exchangeRefreshTokenForAuthTokens(row.refresh_token as string)
      // psn-api hands back Sony's token answer without checking it (2.18.1: `raw.access_token` of whatever came back),
      // so a refused refresh token arrives as an answer with no access token — the stored sign-in is gone and only a
      // fresh npsso brings it back. Nothing is written then (writing would move the expiry of a dead token and fire
      // 214's settle). Sony being down, busy, too slow, or answering with a page that isn't JSON never gets here:
      // sonyFetch throws, and that is no sign-in failure (docs/integrations/playstation.md → Traps).
      if (typeof refreshed.accessToken !== 'string' || !refreshed.accessToken) {
        // Two reads at once (the Games page opens several): the other one renewed it a moment ago, and only this one's
        // old refresh token is refused.
        const renewed = await renewedMeanwhile(String(row.refresh_token), storedRow, now => now.refresh_token !== row.refresh_token && msLeft(now) > 60_000)
        if (!renewed) {
          // The notice is best effort: its failure never turns the answer into a 500.
          try { await notifySignInFailed(supabase, userId) } catch { console.error('psn-api: the sign-in notice was not written') }
          return json({ error: 'reauth_required', sonyMessage: 'PlayStation refused the stored sign-in' })
        }
        accessToken = renewed.access_token as string
      } else {
        accessToken = refreshed.accessToken
        // The old refresh token may be dead from here on: the save is repeated until it lands, the renewal never is.
        const problem = await saveFirmly(() => supabase.from('psn_tokens').update({
          access_token: refreshed.accessToken,
          refresh_token: refreshed.refreshToken ?? row.refresh_token,
          access_token_expires_at: new Date(Date.now() + (refreshed.expiresIn ?? 3600) * 1000).toISOString(),
        }).eq('user_id', userId))
        if (problem) {
          console.error(`psn-api: the renewed sign-in could not be saved (${(problem as AnyRec).code ?? 'error'}); the stored one may no longer work`)
          return json({ error: 'PlayStation renewed the sign-in, but it could not be saved here — if the next read is refused, paste a new npsso in Settings → Subscriptions' })
        }
      }
    }

    const auth = { accessToken }

    switch (action) {
      case 'profile': {
        // Trophy summary rides along: it is one cheap call and it supplies
        // the header's headline stat (level / platinum count), so splitting
        // it into its own round trip would buy nothing.
        const failed: unknown[] = []
        const orNull = (e: unknown) => { failed.push(e); return null }
        const [profile, summary] = await Promise.all([
          getProfileFromAccountId(auth, 'me').catch(orNull),
          getUserTrophyProfileSummary(auth, 'me').catch(orNull),
        ])
        // One missing is shown without it; both because Sony is down is said, not shown as an empty profile.
        if (failed.length === 2 && isPassing(failed[0])) throw failed[0]
        // Region needs the LEGACY profile endpoint (it decodes the region
        // out of that response's npId), so it is best-effort and never
        // allowed to fail the whole profile call.
        // Either payload can carry Sony's 200-with-error envelope (see
        // sonyError above). Profile is the tab's gate, so an expired session
        // must surface HERE as a typed signal rather than as data.
        const sErr = sonyError(summary) ?? sonyError(profile)
        if (sErr && isReauth(sErr)) {
          return json({ error: 'reauth_required', sonyMessage: sErr.message ?? 'Session expired' })
        }
        let region = null
        const onlineId = (profile as AnyRec)?.onlineId
        if (onlineId) region = await getUserRegion(auth, onlineId).catch(() => null)
        return json({
          // Never hand an error envelope on as if it were data.
          profile: sonyError(profile) ? null : profile,
          summary: sonyError(summary) ? null : summary,
          region,
        })
      }

      // The trophy-set list (NPWR ids). Distinct from `played_games` below,
      // which is the store-SKU list carrying real playtime.
      case 'games': {
        const titles = await getUserTitles(auth, 'me')
        const e = sonyError(titles)
        if (e && isReauth(e)) return json({ error: 'reauth_required', sonyMessage: e.message ?? 'Session expired' })
        return json({ titles: listOf(titles, 'trophyTitles') })
      }

      case 'played_games': {
        // The richest call in the library: real playtime (ISO 8601 duration),
        // play count, first/last played, platform category.
        const titles: AnyRec[] = []
        for (let page = 0; page < PLAYED_MAX_PAGES; page++) {
          const res = await getUserPlayedGames(auth, 'me', { limit: PLAYED_PAGE, offset: page * PLAYED_PAGE })
          const e = sonyError(res)
          if (e && isReauth(e)) return json({ error: 'reauth_required', sonyMessage: e.message ?? 'Session expired' })
          const batch = listOf(res, 'titles')
          titles.push(...batch)
          if (batch.length < PLAYED_PAGE) break
        }
        return json({ titles })
      }

      case 'purchased_games': {
        // The ONLY source of "did this come from PS Plus" and of games that
        // were bought but never launched (which played_games can't see).
        // Fragile: a Sony-side GraphQL persisted-query hash change breaks
        // this one call, so it degrades to an empty list rather than taking
        // the tab down with it.
        const games: AnyRec[] = []
        try {
          for (let page = 0; page < PURCHASED_MAX_PAGES; page++) {
            if (Date.now() > until) throw new Error('PlayStation is slow, so the rest was not read')
            const res = await getPurchasedGames(auth, { size: PURCHASED_PAGE, start: page * PURCHASED_PAGE })
            const batch = listOf((res as AnyRec)?.data?.purchasedTitlesRetrieve, 'games')
            games.push(...batch)
            if (batch.length < PURCHASED_PAGE) break
          }
        } catch (e) {
          // A later page failing shouldn't discard the pages that worked —
          // partial PS Plus provenance beats none, as long as we say so.
          const note = `unavailable: ${String((e as Error).message ?? e)}`
          return json(games.length ? { games, note: `partial — ${note}` } : { games: [], note })
        }
        return json({ games })
      }

      case 'title_map': {
        // npTitleId (store SKU) → npCommunicationId (trophy set). Sony caps
        // this at 5 ids per request, so chunk. The client calls this for ONE
        // game when its modal opens — never for a whole library.
        const ids = (body.npTitleIds ?? []).filter(Boolean)
        if (!ids.length) return json({ titles: [] })
        const out: AnyRec[] = []
        for (let i = 0; i < ids.length; i += TITLE_MAP_CHUNK) {
          if (Date.now() > until) break // the rest is asked for again when it is opened
          const chunk = ids.slice(i, i + TITLE_MAP_CHUNK)
          const res = await getUserTrophiesForSpecificTitle(auth, 'me', { npTitleIds: chunk.join(',') })
          out.push(...((res as AnyRec)?.titles ?? []))
        }
        return json({ titles: out })
      }

      case 'title_trophies': {
        // Two calls joined on trophyId: the title's own definitions (names,
        // icons, hidden flag — no rarity on this endpoint) and the user's
        // earned state (dates, rarity %, PS5 partial progress). Neither is
        // useful alone.
        const npc = body.npCommunicationId
        if (!npc) return json({ error: 'npCommunicationId required' }, 400)
        const opts = body.npServiceName ? { npServiceName: body.npServiceName } : undefined

        const [definedRes, earnedRes] = await Promise.all([
          getTitleTrophies(auth, npc, 'all', opts as AnyRec),
          getUserTrophiesEarnedForTitle(auth, 'me', npc, 'all', opts as AnyRec).catch(noneUnlessDown),
        ])

        const earned = new Map<number, AnyRec>()
        for (const t of (earnedRes as AnyRec)?.trophies ?? []) earned.set(t.trophyId, t)

        const trophies = listOf(definedRes, 'trophies').map((d: AnyRec) => {
          const e = earned.get(d.trophyId)
          return {
            trophyId: d.trophyId,
            trophyName: d.trophyName,
            trophyDetail: d.trophyDetail,
            trophyType: d.trophyType,
            trophyIconUrl: d.trophyIconUrl,
            trophyHidden: !!d.trophyHidden,
            trophyGroupId: d.trophyGroupId,
            trophyRewardName: d.trophyRewardName ?? null,
            earned: !!e?.earned,
            earnedDateTime: e?.earnedDateTime ?? null,
            // A string percentage in Sony's own response — parse once here
            // so the client never has to guess the type.
            earnedRate: e?.trophyEarnedRate != null ? parseFloat(e.trophyEarnedRate) : null,
            rarity: e?.trophyRare ?? null,   // 0 UltraRare 1 VeryRare 2 Rare 3 Common
            // Present on partially-completed PS5 progress trophies. Real in
            // the response but absent from psn-api's own TypeScript types.
            progress: e?.progress ?? null,
            progressRate: e?.progressRate ?? null,
          }
        })

        return json({
          trophies,
          rarestTrophies: (earnedRes as AnyRec)?.rarestTrophies ?? [],
          lastUpdatedDateTime: (earnedRes as AnyRec)?.lastUpdatedDateTime ?? null,
        })
      }

      case 'trophy_groups': {
        // Base game vs each DLC pack, with the user's progress per group.
        const npc = body.npCommunicationId
        if (!npc) return json({ error: 'npCommunicationId required' }, 400)
        const opts = body.npServiceName ? { npServiceName: body.npServiceName } : undefined

        const [definedRes, earnedRes] = await Promise.all([
          getTitleTrophyGroups(auth, npc, opts as AnyRec),
          getUserTrophyGroupEarningsForTitle(auth, 'me', npc, opts as AnyRec).catch(noneUnlessDown),
        ])

        const earned = new Map<string, AnyRec>()
        for (const g of (earnedRes as AnyRec)?.trophyGroups ?? []) earned.set(g.trophyGroupId, g)

        const groups = listOf(definedRes, 'trophyGroups').map((g: AnyRec) => {
          const e = earned.get(g.trophyGroupId)
          return {
            trophyGroupId: g.trophyGroupId,
            trophyGroupName: g.trophyGroupName,
            trophyGroupIconUrl: g.trophyGroupIconUrl ?? null,
            definedTrophies: g.definedTrophies ?? null,
            earnedTrophies: e?.earnedTrophies ?? null,
            progress: e?.progress ?? 0,
            // Sony omits this entirely on a group with nothing earned, even
            // though psn-api types it as required.
            lastUpdatedDateTime: e?.lastUpdatedDateTime ?? null,
          }
        })

        return json({ groups, progress: (earnedRes as AnyRec)?.progress ?? null })
      }

      default:
        return json({ error: 'unknown action' }, 400)
    }
  } catch (e) {
    // Sony reports a dead session TWO ways, and the envelope check above only
    // covers one of them. `profile` and `games` get the 200-with-error body;
    // `played_games` (a GraphQL call) instead THROWS -- observed live:
    // `getUserPlayedGames` rejected with "expired jwt token" while `profile`
    // on the very same session returned the envelope. That throw fell through
    // to this catch and left the client with a bare 502, which Supabase's
    // client surfaces only as "Edge Function returned a non-2xx status code"
    // -- the body never reaches the caller, so the real reason was invisible.
    //
    // Classify it with the SAME predicate rather than a second list, and
    // answer 200 so the reason survives the round trip.
    const msg = String((e as Error).message ?? e)
    // Down, busy, slow or unreadable: said as such, with the connection kept. 200, so the app gets the words (see above).
    if (e instanceof ServiceError) return json({ error: msg })
    if (isReauth({ message: msg })) {
      return json({ error: 'reauth_required', sonyMessage: msg })
    }
    return json({ error: msg }, 502)
  }
})
