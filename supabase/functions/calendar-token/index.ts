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

const ALLOWED_ORIGINS = ['https://lasciviens.github.io', 'http://localhost:5173']

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}

// 212: the service refused the stored sign-in — a notice under the bell (and a push, as the owner chose). The database
// builds it from the service code alone (no text, no URL) and writes at most one a day while an unread one is there.
// Best effort: a failure here never changes the answer.
async function notifySignInFailed(db: ReturnType<typeof createClient>, userId: string): Promise<void> {
  const { error } = await db.rpc('notify_service_problem', { p_user: userId, p_service: 'google' })
  if (error) console.error(`calendar-token: the sign-in notice was not written (${error.code ?? 'error'})`)
}

function jsonOrNull(answer: ServiceAnswer): unknown {
  try { return answer.json() } catch { return null }
}

/** Google's own error code (`invalid_grant`, `invalid_client`, …), a fixed word; null when the answer has none. */
function googleErrorCode(answer: ServiceAnswer): string | null {
  const code = (jsonOrNull(answer) as { error?: unknown } | null)?.error
  return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : null
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers })
  }

  try {
    const authHeader = req.headers.get('authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization header' }), {
        status: 401,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      serviceKey()
    )

    const { data: { user }, error: authError } = await supabase.auth.getUser(
      authHeader.replace('Bearer ', '')
    )
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }
    if (!(await isAppUser(user.id))) {
      return new Response(JSON.stringify({ error: 'forbidden' }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    const { data: row, error: fetchError } = await supabase
      .from('user_calendar_tokens')
      .select('refresh_token')
      .eq('user_id', user.id)
      .maybeSingle()

    // A database that didn't answer is not "not connected".
    if (fetchError) throw fetchError
    if (!row) {
      // 404 signals "not connected" — client shows Connect button
      return new Response(JSON.stringify({ error: 'not_connected' }), {
        status: 404,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    // Google keeps the refresh token when it renews, so asking again after a failure changes nothing there.
    let answer: ServiceAnswer
    try {
      answer = await callService('https://oauth2.googleapis.com/token', {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          refresh_token: row.refresh_token,
          client_id:     Deno.env.get('GOOGLE_CLIENT_ID')!,
          client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
          grant_type:    'refresh_token',
        }),
      }, { service: 'Google', limitMs: 20_000, again: 'read' })
    } catch (e) {
      return new Response(JSON.stringify({ error: (e as Error).message }), {
        status: 502,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    if (!answer.ok) {
      const code = googleErrorCode(answer)
      // invalid_grant: Google no longer takes the stored sign-in (revoked, or 7 days old while the app is in Testing).
      const reconnect = code === 'invalid_grant'
      if (reconnect) await notifySignInFailed(supabase, user.id)
      return new Response(JSON.stringify({
        error: reconnect ? 'Google refused the stored sign-in — reconnect Google in Settings → Subscriptions' : `${serviceFailure(answer).message}${code ? ` · ${code}` : ''}`,
        reconnect_required: reconnect,
      }), {
        status: reconnect ? 401 : 502,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    const { access_token, expires_in } = (jsonOrNull(answer) ?? {}) as { access_token?: unknown; expires_in?: unknown }
    if (typeof access_token !== 'string' || !access_token) {
      return new Response(JSON.stringify({ error: unreadableAnswer('Google').message }), {
        status: 502,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    return new Response(JSON.stringify({ access_token, expires_in }), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error(`calendar-token: ${(e as { message?: string } | null)?.message ?? 'error'}`)
    return new Response(JSON.stringify({ error: 'The Google sign-in could not be read — try again in a moment' }), {
      status: 500,
      headers: { ...headers, 'Content-Type': 'application/json' },
    })
  }
})
