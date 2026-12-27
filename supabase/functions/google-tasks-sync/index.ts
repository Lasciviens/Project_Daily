// google-tasks-sync — Phase 3 background poller for the Google Tasks
// integration (migration 071/072). Runs on a pg_cron schedule (migration
// 072, every 20 minutes) so a task added/edited/completed directly in the
// Google Tasks app (phone widget, Assistant, the Tasks web UI) reaches this
// app without anyone opening it — the missing piece Phase 1/2 left: those
// shipped real-time local→Google sync (the outbox, drained on every local
// mutation) and a manual pull button, but nothing that runs unattended.
//
// Until 25.11.2026 it also drained the Google Calendar outbox (135) and read
// Google Calendar's changes back (155); Google Calendar went then (migration
// 208: the owner's "Calendar only" — Google Tasks stays). Apple Calendar is
// the app's calendar (icloud-calendar).
//
// Self-contained (no supabase/functions/_shared/ import) per this repo's
// established Hevy-functions convention — Deno Dashboard deploys don't
// bundle sibling files. This means the Google Tasks REST helpers below are
// a deliberate, acknowledged duplicate of src/features/todo/api/
// googleTasksApi.ts's browser-side versions. If the Tasks API surface
// changes, update both.
//
// Auth: EITHER a real user JWT (the app's "Sync now" on Settings →
// Subscriptions, and its background run when the app opens — both through
// supabase.functions.invoke) OR the shared secret header
// `x-sync-secret: <GOOGLE_TASKS_SYNC_SECRET>` (the cron schedule). Deploy
// with "Enforce JWT Verification" OFF — same reason as every function
// listed in supabase/config.toml.
//
// Body (optional): { full: true } reads every list in full now; { force: true }
// also retries outbox rows that are waiting out a backoff. Without them the
// run reads in full once a day (google_tasks_sync_state.last_full_sync_at,
// migration 145) and otherwise only what Google changed since the last clean
// run. Since this is now the app's only Google → app pull, the browser has no
// copy of it to keep in step.
//
// Token: reuses the ONE Google refresh token stored by calendar-oauth in
// user_calendar_tokens. A refresh without a `scope` parameter returns every
// scope the consent granted: `tasks` (and, for a sign-in made before
// 25.11.2026, the Calendar scopes too — unused now, gone after a reconnect).
//
// Why the migration-071 RPCs needed a migration-072 change to be callable
// from here: they scope writes via `user_id = (SELECT auth.uid())`, which
// is NULL for a service-role caller (no user JWT on that connection at
// all). Every RPC call below passes p_user_id explicitly; the RPC honors it
// only when auth.role() = 'service_role' (a claim only the platform's own
// service key can present) — see migration 072's header comment.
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
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey, x-sync-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  serviceKey(),
)

// deno-lint-ignore no-explicit-any
type AnyRecord = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- loose outside JSON, read field by field all through this function

// The block between the <google-tasks-rules> markers is a HAND MIRROR of
// src/features/todo/api/googleTasksRules.ts — edit it there, then copy the
// block here; scripts/verify-google-tasks.cjs fails when they differ.

// <google-tasks-rules>
/** Google's `due` is a date: "only date information is recorded; the time
 *  portion of the timestamp is discarded". It comes back as midnight UTC of
 *  that date, so the date part IS the day — converting it to a local time
 *  read as the day before anywhere west of UTC. */
export function googleDueToDate(due: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(due ?? '')
  return m ? m[1] : null
}

/** A local day (YYYY-MM-DD) as Google's `due`: midnight UTC of that day. */
export function dateToGoogleDue(date: string | null | undefined): string | null {
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00.000Z` : null
}

/** What a failed Tasks API call means for the owner. */
export type GoogleTasksFailureKind = 'auth' | 'scope' | 'api_disabled' | 'rate_limit' | 'not_found' | 'other'

/** The machine-readable reasons in a Google error body:
 *  `{ error: { errors: [{ reason }], details: [{ reason }] } }` — e.g. a token
 *  without the Tasks scope answers 403 with `insufficientPermissions` and
 *  `ACCESS_TOKEN_SCOPE_INSUFFICIENT`. Anything else reads as no reasons. */
export function googleErrorReasons(body: unknown): string[] {
  const err = body && typeof body === 'object' ? (body as Record<string, unknown>).error : null
  if (!err || typeof err !== 'object') return []
  const out: string[] = []
  for (const key of ['errors', 'details']) {
    const list = (err as Record<string, unknown>)[key]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const reason = item && typeof item === 'object' ? (item as Record<string, unknown>).reason : null
      if (typeof reason === 'string') out.push(reason)
    }
  }
  return out
}

/** HTTP status + reasons → kind. Never a guess from the message text. */
export function googleTasksFailureKind(status: number, reasons: readonly string[]): GoogleTasksFailureKind {
  const has = (...r: string[]) => r.some(x => reasons.includes(x))
  if (status === 401) return 'auth'
  if (status === 404) return 'not_found'
  if (has('ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions')) return 'scope'
  if (has('SERVICE_DISABLED', 'accessNotConfigured')) return 'api_disabled'
  if (status === 429 || has('rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED')) return 'rate_limit'
  return 'other'
}

/** The error text the owner reads (toast, Settings → Subscriptions, Errors). */
export function googleTasksFailureText(kind: GoogleTasksFailureKind, status: number, apiMessage?: string | null): string {
  switch (kind) {
    case 'auth': return 'Google sign-in expired: reconnect Google in Settings → Subscriptions'
    case 'scope': return 'Google Tasks access was not granted: reconnect Google in Settings → Subscriptions and allow Tasks'
    case 'api_disabled': return 'The Google Tasks API is turned off for this app\'s Google Cloud project'
    case 'rate_limit': return 'Google Tasks is busy (rate limit): the next sync tries again'
    default: {
      const detail = (apiMessage ?? '').trim()
      return `Google Tasks error ${status}${detail ? `: ${detail}` : ''}`
    }
  }
}

/** Every list is read in full again once the last full read is this old. */
export const GOOGLE_TASKS_FULL_EVERY_MS = 24 * 60 * 60 * 1000
/** An incremental read starts this long before the last clean run (clock skew). */
export const GOOGLE_TASKS_LOOKBACK_MS = 60_000

export type GoogleTasksPullPlan = { mode: 'full' } | { mode: 'incremental'; updatedMin: string }

/** Full or incremental for this run. Full: asked for ("Sync now"), never
 *  synced cleanly, or no clean full read in the last day (before migration 145
 *  there is no last_full_sync_at, so every run is full). Incremental: tasks
 *  Google changed since the last clean run, minus the look-back. */
export function googleTasksPullPlan(
  state: { last_success_at?: string | null; last_full_sync_at?: string | null } | null | undefined,
  nowMs: number,
  forceFull = false,
): GoogleTasksPullPlan {
  const lastSuccess = Date.parse(state?.last_success_at ?? '')
  const lastFull = Date.parse(state?.last_full_sync_at ?? '')
  if (forceFull || !Number.isFinite(lastSuccess) || !Number.isFinite(lastFull) || nowMs - lastFull >= GOOGLE_TASKS_FULL_EVERY_MS) {
    return { mode: 'full' }
  }
  return { mode: 'incremental', updatedMin: new Date(lastSuccess - GOOGLE_TASKS_LOOKBACK_MS).toISOString() }
}
// </google-tasks-rules>

// The next block mirrors src/features/todo/api/googleTasksAnswers.ts the same way.
// <google-tasks-answers>
/** An id's own characters. The rows the ids come from (google_tasks_outbox, tasks, google_task_lists) can be written by the
 *  browser, and the call carries the owner's sign-in: an id with a slash or a dot in it leads to any other Google address. */
const GOOGLE_ID = /^[A-Za-z0-9_@=-]{1,200}$/
export function googleId(id: unknown): string {
  if (typeof id !== 'string' || !GOOGLE_ID.test(id)) throw new Error('A Google Tasks id stored here is not an id Google gives, so nothing was sent')
  return id
}
/** The only places an id joins an address (verify-google-tasks.cjs). */
export const listAt = (list: unknown): string => `/users/@me/lists/${googleId(list)}`
export const tasksOf = (list: unknown): string => `/lists/${googleId(list)}/tasks`
export const taskAt = (list: unknown, task: unknown): string => `${tasksOf(list)}/${googleId(task)}`

/** What a create row remembers of a task it sent to Google (`payload.create_sent`), written BEFORE it is sent. The Tasks
 *  API takes no id of ours, so a create sent twice is a second task: when the answer never came (a limit, a lost
 *  connection, a closed tab), the next try first looks for a task like this one. */
export interface CreateSent { at: string; list: string; title: string; notes: string; due: string | null; parent: string | null }

export function createToSend(
  task: { title: string; description?: string | null; due_date?: string | null }, list: string, parent: string | undefined, nowMs: number,
): CreateSent {
  return { at: new Date(nowMs).toISOString(), list, title: task.title, notes: task.description ?? '', due: dateToGoogleDue(task.due_date), parent: parent ?? null }
}

/** The row's `create_sent`, or null when there is none — or when it isn't what this app writes (the browser can write
 *  the table): the list becomes part of an address, so only an id's own characters pass. */
export function createSentOf(payload: Record<string, unknown> | null | undefined): CreateSent | null {
  const s = payload?.create_sent as Partial<CreateSent> | null | undefined
  if (!s || typeof s !== 'object' || typeof s.at !== 'string' || !Number.isFinite(Date.parse(s.at))) return null
  if (typeof s.list !== 'string' || !GOOGLE_ID.test(s.list) || typeof s.title !== 'string') return null
  const text = (v: unknown) => (typeof v === 'string' ? v : null)
  return { at: s.at, list: s.list, title: s.title, notes: text(s.notes) ?? '', due: text(s.due), parent: text(s.parent) }
}

/** Google may take a moment to show a task it just took in: one sent less than this ago and not found is waited for. */
export const GOOGLE_SHOWS_WITHIN_MS = 2 * 60_000
export const isJustSent = (sent: CreateSent, nowMs: number): boolean => nowMs - Date.parse(sent.at) < GOOGLE_SHOWS_WITHIN_MS

/** Whether a task found for an unanswered create is surely the one it made: last changed when it was sent. The same words
 *  typed in Google Tasks later, or ours changed there since, is the owner's own task: never deleted from here. */
export const isSurelyOurs = (remote: { updated?: string | null }, sent: CreateSent): boolean =>
  Math.abs(Date.parse(remote.updated ?? '') - Date.parse(sent.at)) <= GOOGLE_SHOWS_WITHIN_MS

/** Google's clock and ours may differ by this much. */
export const GOOGLE_CREATE_MARGIN_MS = 5 * 60_000
/** Where the look for an unanswered create starts (`updatedMin`). */
export const lookFrom = (sent: CreateSent): string => new Date(Date.parse(sent.at) - GOOGLE_CREATE_MARGIN_MS).toISOString()

/** Whether a task on Google is the one an unanswered create made: the same words, day and parent, there since then. */
export function isTaskSent(
  remote: { title?: unknown; notes?: unknown; due?: string | null; parent?: string | null; updated?: string | null; deleted?: boolean | null }, sent: CreateSent,
): boolean {
  const same = (a: unknown, b: string) => (typeof a === 'string' ? a : '').replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim()
  return !remote.deleted && same(remote.title, sent.title) && same(remote.notes, sent.notes)
    && googleDueToDate(remote.due) === googleDueToDate(sent.due) && (remote.parent ?? null) === sent.parent
    && Date.parse(remote.updated ?? '') >= Date.parse(sent.at) - GOOGLE_CREATE_MARGIN_MS
}

/** One page of a list answer, or null when the answer is not one: a list with nothing in it has no `items`, but it
 *  still says what it is (`kind`). An error page read as "no items" once meant "every list is gone". */
export function googlePage<T>(answer: unknown): { items: T[]; next?: string } | null {
  if (!answer || typeof answer !== 'object') return null
  const { items, kind, nextPageToken } = answer as { items?: unknown; kind?: unknown; nextPageToken?: unknown }
  if (items === undefined ? typeof kind !== 'string' : !Array.isArray(items)) return null
  return { items: (items ?? []) as T[], ...(typeof nextPageToken === 'string' && nextPageToken ? { next: nextPageToken } : {}) }
}

/** One task or one list as Google sends it: without its id it is not one. */
export const hasGoogleId = (answer: unknown): boolean =>
  !!answer && typeof answer === 'object' && typeof (answer as { id?: unknown }).id === 'string' && !!(answer as { id: string }).id
// </google-tasks-answers>

const TASKS_BASE = 'https://www.googleapis.com/tasks/v1'

// Mirrors src/features/todo/api/googleTasksApi.ts's GoogleTasksApiError /
// isGoogleTaskNotFound exactly — Deno can't import that file (no _shared/
// imports per this repo's edge-function convention), so keep any change to
// this class mirrored here by hand. Carries the real HTTP status so "was
// this task genuinely deleted, or did the request merely fail?" is decided
// on the status, never a message substring match.
class GoogleTasksApiError extends Error {
  readonly status: number
  readonly kind: GoogleTasksFailureKind
  constructor(status: number, message: string, kind: GoogleTasksFailureKind = googleTasksFailureKind(status, [])) {
    super(message)
    this.name = 'GoogleTasksApiError'
    this.status = status
    this.kind = kind
  }
}
function isGoogleTaskNotFound(error: unknown): boolean {
  return error instanceof GoogleTasksApiError && error.status === 404
}

/** One run's Google access token, and when the run must have ended: no call starts after it, none lasts past it. */
interface Access { bearer: string; until: number }

// One call's limit, a read's second try included. A write is never sent again here: the outbox tries it later, and looks
// first when it may have landed.
const GOOGLE_CALL_MS = 20_000

async function googleRequest(token: Access, path: string, options: RequestInit = {}): Promise<AnyRecord | null> {
  const answer = await callService(`${TASKS_BASE}${path}`, {
    ...options,
    headers: {
      'Authorization': `Bearer ${token.bearer}`,
      'Content-Type':  'application/json',
      ...(options.headers ?? {}),
    },
  }, { service: 'Google Tasks', limitMs: GOOGLE_CALL_MS, until: token.until })
  if (!answer.ok) {
    let data: AnyRecord | null = null
    try { data = answer.json() as AnyRecord | null } catch { /* an error page: the status says enough */ }
    const kind = googleTasksFailureKind(answer.status, googleErrorReasons(data))
    throw new GoogleTasksApiError(answer.status, googleTasksFailureText(kind, answer.status, data?.error?.message), kind)
  }
  if (answer.status === 204 || !answer.bytes.byteLength) return null
  return answer.json() as AnyRecord
}

/** A call whose answer is one task. */
async function googleTask(token: Access, path: string, options: RequestInit = {}): Promise<AnyRecord> {
  const task = await googleRequest(token, path, options)
  if (!hasGoogleId(task)) throw unreadableAnswer('Google Tasks')
  return task!
}

/** Every page of a list. A page that isn't one fails the whole read: a part of a list is never taken for all of it. */
async function googlePages(token: Access, path: string, params: Record<string, string>): Promise<AnyRecord[]> {
  const out: AnyRecord[] = []
  let pageToken: string | undefined
  do {
    const qs = new URLSearchParams({ maxResults: '100', ...params, ...(pageToken ? { pageToken } : {}) })
    const page = googlePage<AnyRecord>(await googleRequest(token, `${path}?${qs}`))
    if (!page) throw unreadableAnswer('Google Tasks')
    out.push(...page.items)
    pageToken = page.next
  } while (pageToken)
  return out
}

// ── Task lists ──────────────────────────────────────────────────────────────
async function fetchGoogleTaskLists(token: Access): Promise<AnyRecord[]> {
  const lists = await googlePages(token, '/users/@me/lists', {})
  // An account always has its default list: none at all is not an answer.
  if (!lists.length || !lists.every(hasGoogleId)) throw unreadableAnswer('Google Tasks')
  return lists
}
async function fetchDefaultGoogleTaskList(token: Access): Promise<AnyRecord> {
  return await googleTask(token, '/users/@me/lists/@default')
}
/** Whether a list is gone on Google, asked about the list itself (404): never read from a list of lists that left it out. */
async function isGoogleListGone(token: Access, googleListId: string): Promise<boolean> {
  try { await googleRequest(token, listAt(googleListId)) } catch (e) {
    if (isGoogleTaskNotFound(e)) return true
    throw e
  }
  return false
}

// ── Tasks ────────────────────────────────────────────────────────────────────
// Completed, hidden (cleared, or completed in Google's own apps — those come
// back only with showHidden) and deleted tasks too: a pull mirrors every
// state change, not only open tasks. Assigned tasks (from Docs or Chat,
// `showAssigned`) are left out on purpose — see docs/integrations/google-tasks.md.
const listTasks = (token: Access, listId: string, updatedMin?: string) =>
  googlePages(token, tasksOf(listId), {
    showCompleted: 'true', showHidden: 'true', showDeleted: 'true',
    ...(updatedMin ? { updatedMin } : {}),
  })

function createGoogleTask(token: Access, listId: string, task: AnyRecord, opts?: { parent?: string }) {
  const body: AnyRecord = { title: task.title }
  const due = dateToGoogleDue(task.due_date)
  if (due) body.due = due
  if (task.description) body.notes = task.description
  const qs = opts?.parent ? `?${new URLSearchParams({ parent: googleId(opts.parent) })}` : ''
  return googleTask(token, `${tasksOf(listId)}${qs}`, { method: 'POST', body: JSON.stringify(body) })
}
function updateGoogleTask(token: Access, listId: string, googleTaskId: string, task: AnyRecord) {
  const body = {
    title: task.title,
    notes: task.description ?? '',
    due:   dateToGoogleDue(task.due_date),
  }
  return googleTask(token, taskAt(listId, googleTaskId), { method: 'PATCH', body: JSON.stringify(body) })
}
const completeGoogleTask = (token: Access, listId: string, id: string) =>
  googleTask(token, taskAt(listId, id), { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
const reopenGoogleTask = (token: Access, listId: string, id: string) =>
  googleTask(token, taskAt(listId, id), { method: 'PATCH', body: JSON.stringify({ status: 'needsAction', completed: null }) })
const deleteGoogleTask = (token: Access, listId: string, id: string) =>
  googleRequest(token, taskAt(listId, id), { method: 'DELETE' })
function moveGoogleTask(token: Access, listId: string, id: string, opts: { destinationTasklist?: string; parent?: string }) {
  const qs = new URLSearchParams()
  if (opts.destinationTasklist) qs.set('destinationTasklist', googleId(opts.destinationTasklist))
  if (opts.parent) qs.set('parent', googleId(opts.parent))
  const suffix = qs.toString() ? `?${qs}` : ''
  return googleTask(token, `${taskAt(listId, id)}/move${suffix}`, { method: 'POST' })
}
function getGoogleTask(token: Access, listId: string, id: string) {
  return googleTask(token, taskAt(listId, id))
}

// ── Local-side list/parent resolution (mirrors googleTasksOutbox.ts) ───────
// A read error here used to be indistinguishable from "no row found" — both
// left `data` null and fell through to the default/undefined fallback,
// silently mis-resolving a task's real list/parent on a transient DB
// failure rather than surfacing it.
/** The list and the parent of a task, looked up in the task's own account only. */
async function resolveGoogleListId(userId: string, googleTasklistId: string | null): Promise<string> {
  if (!googleTasklistId) return '@default'
  const { data, error } = await supabase.from('google_task_lists').select('google_id').eq('user_id', userId).eq('id', googleTasklistId).maybeSingle()
  if (error) throw error
  return googleId(data?.google_id ?? '@default')
}
async function resolveGoogleParentId(userId: string, parentTaskId: string | null): Promise<string | undefined> {
  if (!parentTaskId) return undefined
  const { data, error } = await supabase.from('tasks').select('google_task_id').eq('user_id', userId).eq('id', parentTaskId).maybeSingle()
  if (error) throw error
  return data?.google_task_id ? googleId(data.google_task_id) : undefined
}
async function fetchTask(taskId: string): Promise<AnyRecord | null> {
  const { data, error } = await supabase.from('tasks').select('*').eq('id', taskId).maybeSingle()
  if (error) throw error
  return data
}
/** The row's claim ran out (5 minutes) and another drain took it over: that one finishes it, this one stops. */
class RowTaken extends Error {
  constructor() { super('Another sync took this change over') }
}

async function patchOutboxPayload(row: OutboxRow, payload: AnyRecord): Promise<void> {
  const { data, error } = await supabase.from('google_tasks_outbox').update({ payload })
    .eq('id', row.id).eq('claimed_at', row.claimed_at).select('id')
  if (error) throw error
  if (!data?.length) throw new RowTaken()
}
async function applySnapshot(taskId: string, userId: string, remote: AnyRecord, clear = false) {
  const { error } = await supabase.rpc('apply_google_task_snapshot', {
    p_task_id: taskId,
    p_google_task_id: clear ? null : remote.id,
    p_google_updated_at: remote.updated ?? null,
    p_google_etag: remote.etag ?? null,
    p_google_position: remote.position ?? null,
    p_google_web_view_link: remote.webViewLink ?? null,
    p_google_links: remote.links ?? null,
    p_google_hidden: remote.hidden ?? false,
    p_google_deleted: remote.deleted ?? false,
    p_clear_google_task_id: clear,
    p_user_id: userId,
  })
  if (error) throw error
}

// ── Outbox drain (push local → Google) ──────────────────────────────────────
// Same three operations as googleTasksOutbox.ts's browser drain, but this
// one respects next_retry_at (the browser's manual drain deliberately
// ignores it — "a human just asked for it"); the scheduled poller has no
// such urgency and must not hammer a task that's mid-backoff.
interface OutboxRow { id: string; user_id: string; task_id: string; operation: 'create' | 'update' | 'delete'; payload: AnyRecord; attempts: number; claimed_at: string }

// Migration 079's stale-delete-safety net. UNLIKE the browser drain's
// version (a real user JWT, so auth.uid() resolves the caller), this
// service-role caller has NO JWT at all — effective_user_id(p_user_id)
// returns p_user_id verbatim for service_role, and NULL if it's omitted.
// Passing p_user_id here is not optional: without it the UPDATE's
// `user_id = v_user_id` becomes `user_id = NULL`, which matches ZERO rows
// (real bug, caught in review) — the clear would silently no-op on every
// single cron-drained delete, leaving 079's whole stale-delete guard dead
// on this path while still working from the browser.
async function clearGoogleTaskIdIfMatches(taskId: string, expectedGoogleTaskId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('clear_google_task_id_if_matches', {
    p_task_id: taskId, p_expected_google_task_id: expectedGoogleTaskId, p_user_id: userId,
  })
  if (error) throw error
  return !!data
}

// Mirrors src/features/todo/api/googleTasksOutboxRules.ts's
// shouldSkipPendingCreate() exactly — Deno can't import that file (no
// _shared/ imports per this repo's edge-function convention), so keep any
// change to that logic mirrored here by hand.
function shouldSkipPendingCreate(task: AnyRecord, forceRecreate: boolean): boolean {
  // Opt-out is absolute — never bypassed, not even by forceRecreate.
  if (!task.google_sync_enabled) return true
  // Already created — skip, don't duplicate. forceRecreate bypasses ONLY
  // this guard (a Reopen's google_task_id is known-dead).
  if (task.google_task_id && !forceRecreate) return true
  return false
}

// ─────────────────────────────────────────────────────────────────────────────
// processCreate — checkpoint-in-place, never a second outbox row. Mirrors
// src/features/todo/api/googleTasksOutbox.ts's processCreate exactly; see
// that file's header comment for the full rationale (a second outbox row
// for cleanup sorts AFTER the original row under 079's per-task FIFO claim
// and could never be claimed while the original is still outstanding — a
// design bug, not a rare edge case, found reviewing this exact function a
// second time). Every state transition — "a remote task now exists" /
// "that remote task must be deleted, not adopted" — is checkpointed into
// THIS row's own payload via patchOutboxPayload, never a new row.
/** The task an unanswered create of this row made on Google, or null: looked for in the list it was sent to, since then,
 *  and never one a task here is already linked to. A look that fails throws, so nothing is sent on a guess. */
async function findTaskSent(token: Access, userId: string, sent: CreateSent): Promise<AnyRecord | null> {
  let since: AnyRecord[]
  try { since = await listTasks(token, sent.list, lookFrom(sent)) } catch (e) {
    if (isGoogleTaskNotFound(e)) return null // the list itself is gone, and its tasks with it
    throw e
  }
  for (const rt of since) {
    if (!hasGoogleId(rt) || !isTaskSent(rt, sent)) continue
    const { data, error } = await supabase.from('tasks').select('id').eq('user_id', userId).eq('google_task_id', rt.id).maybeSingle()
    if (error) throw error
    if (!data) return rt
  }
  return null
}

async function processCreate(token: Access, userId: string, row: OutboxRow): Promise<void> {
  let remote = row.payload.created_remote_task as AnyRecord | undefined
  let wasReused = !!remote
  // The list a checkpointed remote task actually lives in — resolved ONCE
  // at create time and checkpointed alongside created_remote_task (mirrors
  // googleTasksOutbox.ts exactly; see that file's comment on this same
  // variable for the full rationale — re-resolving on every retry could
  // point at a list the task has since MOVED to; it is moved there below).
  let listId = row.payload.created_remote_tasklist as string | undefined

  if (remote && row.payload.abandon) {
    try {
      await deleteGoogleTask(token, listId!, remote.id)
    } catch (err) {
      if (!isGoogleTaskNotFound(err)) throw err
    }
    return // cleanup landed — the drain loop deletes this row, done.
  }

  if (!remote) {
    // An earlier try was sent and its answer never came: look for its task before sending another — also when the task
    // was deleted, cancelled or opted out here since: the one on Google then goes, or the next pull would bring it back.
    const sent = createSentOf(row.payload)
    const found = sent ? await findTaskSent(token, userId, sent) : null
    if (sent && !found && isJustSent(sent, Date.now())) throw new Error('Google may still be taking this task in — it is looked for again in a moment')
    const task = await fetchTask(row.task_id)
    if (!found && (!task || shouldSkipPendingCreate(task, !!row.payload.force_recreate))) return // nothing to create

    if (sent && found) {
      listId = sent.list
      remote = found
      wasReused = true // it holds the words of that try: the update below brings today's
    } else {
      if (!task) return
      listId = await resolveGoogleListId(userId, task.google_tasklist_id)
      const parent = await resolveGoogleParentId(userId, task.parent_task_id)
      // Written before the POST: whatever happens to the answer, the next try knows one was sent.
      await patchOutboxPayload(row, { ...row.payload, create_sent: createToSend(task as { title: string }, listId, parent, Date.now()) })
      try { remote = await createGoogleTask(token, listId, task, { parent }) } catch (err) {
        // Google said no: nothing was made, so the next try has nothing to look for, and says Google's reason again.
        if (err instanceof GoogleTasksApiError && err.status < 500 && err.status !== 408) {
          const { create_sent: _none, ...rest } = row.payload
          void _none
          await patchOutboxPayload(row, rest).catch(() => {})
        }
        throw err
      }
    }

    try {
      await patchOutboxPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId })
    } catch (checkpointError) {
      // The drain that took this row over finds the task by create_sent; so does the next try of one that was found.
      if (checkpointError instanceof RowTaken || wasReused) throw checkpointError
      await supabase.from('app_error_logs').insert({
        user_id: userId, message: `Failed to checkpoint Google Task create: ${(checkpointError as Error).message}`,
        context: { taskId: row.task_id },
      }).then(() => {}, () => {})
      await patchOutboxPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId, abandon: true }).catch(() => {
        // Best-effort — see googleTasksOutbox.ts's identical comment: if
        // THIS also fails, the next retry finds the task by its create_sent.
      })
      throw checkpointError
    }
  }

  // Re-check the LIVE row every time before adopting remote — the user (or
  // another write door) can cancel/opt out while the create was in flight,
  // or between retries of a checkpointed row.
  const { data: liveTask, error: liveTaskError } = await supabase
    .from('tasks').select('id, google_sync_enabled, status, google_task_id').eq('id', row.task_id).maybeSingle()
  if (liveTaskError) throw liveTaskError
  // Linked to another Google task meanwhile: this one is a second copy.
  const linkedElsewhere = !!liveTask?.google_task_id && liveTask.google_task_id !== remote.id && !row.payload.force_recreate
  const stillWantsThisTask = !!liveTask && liveTask.google_sync_enabled && liveTask.status !== 'cancelled' && !linkedElsewhere

  if (!stillWantsThisTask) {
    // Found by its words, and not surely ours: the owner may have typed it there. It stays, and the next pull brings it in.
    const sent = createSentOf(row.payload)
    if (sent && !isSurelyOurs(remote, sent)) return
    try {
      await deleteGoogleTask(token, listId!, remote.id)
      return
    } catch (err) {
      if (isGoogleTaskNotFound(err)) return
      await patchOutboxPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId, abandon: true })
      throw err
    }
  }

  const task = await fetchTask(row.task_id)

  // In-flight-edit gap fixed (mirrors the browser drain exactly): a local
  // edit landing between the original POST and this retry finally
  // persisting the id would otherwise never reach Google — the DB trigger
  // only enqueues an 'update' row once google_task_id is actually set.
  // Pushing a fresh PATCH with the task's CURRENT fields on every
  // reused-checkpoint pass closes that window.
  // The same for a move: a list or parent changed here before the task was
  // linked has no 'update' row of its own either (24.12.2026).
  if (wasReused && task) {
    const list = await resolveGoogleListId(userId, task.google_tasklist_id)
    const parent = await resolveGoogleParentId(userId, task.parent_task_id)
    if (list !== listId || (remote.parent ?? null) !== (parent ?? null)) {
      remote = await placeTask(token, userId, remote.id, listId!, list, parent)
      listId = list
      await patchOutboxPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId })
    }
    remote = await updateGoogleTask(token, listId!, remote.id, task)
  }

  await applySnapshot(row.task_id, userId, remote)

  if (task?.status === 'done') {
    const completed = await completeGoogleTask(token, listId!, remote.id)
    await applySnapshot(row.task_id, userId, completed)
  }
}

/** "No list" (`@default`) and the default list by its own id are one list. */
async function isSameList(a: string, b: string, userId: string): Promise<boolean> {
  if (a === b) return true
  if (a !== '@default' && b !== '@default') return false
  const { data, error } = await supabase.from('google_task_lists').select('google_id').eq('user_id', userId).eq('is_default', true).limit(1)
  if (error) throw error
  return data?.[0]?.google_id === (a === '@default' ? b : a)
}

/** Puts a task in the list and under the parent it has here; an id already there is left as it is (tasks.move has no
 *  documented no-op, and a retry used to move it again). A move to another list whose answer never came: the task is no
 *  longer in its old list, so it is looked for in the new one first (that 404 used to fail the row for good). */
async function placeTask(token: Access, userId: string, id: string, from: string, to: string, parent: string | undefined): Promise<AnyRecord> {
  if (await isSameList(from, to, userId)) from = to
  let at = from
  let now: AnyRecord | null = null
  try { now = await getGoogleTask(token, from, id) } catch (err) {
    if (from === to || !isGoogleTaskNotFound(err)) throw err
  }
  if (from !== to && (!now || now.deleted)) { now = await getGoogleTask(token, to, id); at = to }
  if (at === to && (now!.parent ?? null) === (parent ?? null)) return now!
  return moveGoogleTask(token, at, id, { destinationTasklist: at === to ? undefined : to, parent })
}

async function processUpdate(token: Access, userId: string, row: OutboxRow): Promise<void> {
  const task = await fetchTask(row.task_id)
  if (!task || !task.google_task_id) return

  const prevParent   = (row.payload.prev_parent_task_id as string | null | undefined) ?? null
  const prevTasklist = (row.payload.prev_google_tasklist_id as string | null | undefined) ?? null
  const parentChanged   = task.parent_task_id !== prevParent
  const tasklistChanged = task.google_tasklist_id !== prevTasklist
  const currentListId = await resolveGoogleListId(userId, task.google_tasklist_id)

  if (parentChanged || tasklistChanged) {
    const originListId = tasklistChanged ? await resolveGoogleListId(userId, prevTasklist) : currentListId
    const parent = await resolveGoogleParentId(userId, task.parent_task_id)

    // A retry finds the task in place and moves nothing (mirrors googleTasksOutbox.ts exactly).
    await applySnapshot(task.id, userId, await placeTask(token, userId, task.google_task_id, originListId, currentListId, parent))
  }

  const patched = await updateGoogleTask(token, currentListId, task.google_task_id, task)
  if (task.status === 'done' && patched.status !== 'completed') {
    await applySnapshot(task.id, userId, await completeGoogleTask(token, currentListId, task.google_task_id))
  } else if (task.status !== 'done' && patched.status === 'completed') {
    await applySnapshot(task.id, userId, await reopenGoogleTask(token, currentListId, task.google_task_id))
  } else {
    await applySnapshot(task.id, userId, patched)
  }
}

async function processDelete(token: Access, userId: string, row: OutboxRow) {
  const googleTaskId = row.payload.google_task_id as string | undefined
  if (!googleTaskId) return
  const listId = await resolveGoogleListId(userId, (row.payload.google_tasklist_id as string | null) ?? null)
  try {
    await deleteGoogleTask(token, listId, googleTaskId)
  } catch (err) {
    if (!isGoogleTaskNotFound(err)) throw err
  }
  // Migration 079's stale-delete-safety net — only clears the local id if
  // it STILL matches what THIS delete targeted (mirrors googleTasksOutbox.ts
  // exactly; no longer the unconditional apply_google_task_snapshot(p_clear_
  // google_task_id=true) call, which had no such guard).
  await clearGoogleTaskIdIfMatches(row.task_id, googleTaskId, userId)
}

// Claims via FOR UPDATE SKIP LOCKED (migration 073) rather than a plain
// SELECT — this poller and the browser's real-time drain can otherwise both
// pick up the SAME pending row (a genuine race, not hypothetical: Google's
// own HTTP round-trip is exactly where the window lives) and both call
// Google for the same 'create', producing a real duplicate task.
async function drainOutbox(token: Access, userId: string, force: boolean, deadline: number): Promise<{ drained: number; failed: number; left: number }> {
  const { data: rows, error } = await supabase.rpc('claim_google_tasks_outbox', {
    p_respect_backoff: !force, p_user_id: userId,
  })
  if (error) throw error

  let drained = 0, failed = 0
  const claimed = (rows ?? []) as OutboxRow[]
  for (const [i, row] of claimed.entries()) {
    // Out of time (a slow Google): the rows not started are given back, not counted as failed, and wait for the next run.
    if (Date.now() > deadline) {
      const left = claimed.slice(i).map(r => r.id)
      const { error: releaseError } = await supabase.from('google_tasks_outbox').update({ claimed_at: null }).in('id', left)
      if (releaseError) throw releaseError
      return { drained, failed, left: left.length }
    }
    try {
      if (row.operation === 'create')      await processCreate(token, userId, row)
      else if (row.operation === 'update') await processUpdate(token, userId, row)
      else                                 await processDelete(token, userId, row)
      // The row delete's own error is now checked (real gap fixed): a
      // failure here used to still increment `drained`, hiding the fact
      // that the outbox row (and any checkpoint state it carried) was
      // still sitting there — falling through to the catch below instead
      // schedules a real retry.
      const { error: deleteError } = await supabase.from('google_tasks_outbox').delete().eq('id', row.id).eq('claimed_at', row.claimed_at)
      if (deleteError) throw deleteError
      drained++
    } catch (e) {
      if (e instanceof RowTaken) continue // the other drain reports it
      failed++
      const attempts = row.attempts + 1
      const backoffSeconds = Math.min(3600, 30 * 2 ** attempts)
      await supabase.from('google_tasks_outbox').update({
        attempts, last_error: (e as Error).message,
        next_retry_at: new Date(Date.now() + backoffSeconds * 1000).toISOString(),
        claimed_at: null, // release the claim so a later retry can pick it up again
      }).eq('id', row.id).eq('claimed_at', row.claimed_at)
    }
  }
  return { drained, failed, left: 0 }
}

// ── Pull (Google → local) ───────────────────────────────────────────────────
// Mirrors Google's lists into google_task_lists and returns the confirmed
// rows, which of them are new (a new list is read in full whatever the
// run's plan — an incremental read would miss its older tasks) and the lists
// that could not be mirrored. One list's failure no longer hides silently:
// it used to be dropped from the run with no error at all (the upsert's
// error was never read), so its tasks never arrived — exactly what Google's
// duplicate list names did against migration 076's title index (dropped in
// 145).
//
// Also reconciles STALE lists: a list deleted on Google's side used to keep
// its local row forever (upsert-only, nothing ever removed it). Before
// dropping a stale list's row, every task that belonged to it is DETACHED
// (google_task_id/google_tasklist_id/google_sync_enabled all cleared
// together — migration 074): a Task has no identity independent of its list
// in this API (every endpoint addresses one via /lists/{tasklist}/tasks/
// {task}), so a google_task_id left behind would 404 on every later write.
interface ListMirror {
  rows:   { id: string; google_id: string }[]
  newIds: Set<string>
  errors: AnyRecord
  /** Lists Google left out without saying whether they are gone: reported, and nothing waits for them. */
  unclear: string[]
}

async function syncGoogleTaskLists(token: Access, userId: string): Promise<ListMirror> {
  const [lists, defaultList] = await Promise.all([fetchGoogleTaskLists(token), fetchDefaultGoogleTaskList(token)])

  const { data: before, error: beforeError } = await supabase.from('google_task_lists').select('id, google_id, title').eq('user_id', userId)
  if (beforeError) throw beforeError
  const knownGoogleIds = new Set((before ?? []).map((r: AnyRecord) => r.google_id as string))

  const mirror: ListMirror = { rows: [], newIds: new Set(), errors: {}, unclear: [] }
  for (const l of lists) {
    const { data, error } = await supabase.from('google_task_lists').upsert({
      user_id: userId, google_id: l.id, title: l.title ?? '',
      is_default: l.id === defaultList.id, google_etag: l.etag, google_updated_at: l.updated,
    }, { onConflict: 'user_id,google_id' }).select('id, google_id').single()
    if (error || !data) {
      mirror.errors[l.id] = `list not mirrored: ${errorText(error ?? 'no row returned')}`
      continue
    }
    mirror.rows.push(data)
    if (!knownGoogleIds.has(l.id)) mirror.newIds.add(data.id)
  }

  // A list Google's answer left out is asked about by its own id first: only its 404 lets its tasks go. A short or
  // broken list of lists can then never detach the owner's tasks from Google.
  const currentGoogleIds = new Set(lists.map((l: AnyRecord) => l.id))
  const staleIds: string[] = []
  for (const row of (before ?? []) as AnyRecord[]) {
    if (currentGoogleIds.has(row.google_id)) continue
    try {
      if (await isGoogleListGone(token, row.google_id)) staleIds.push(row.id)
    } catch (e) {
      // Google said neither yes nor no about this one list: it stays, it is reported, and the other lists are read. Like a
      // single task's failure it doesn't hold back the last good run: it could answer the same for ever.
      mirror.unclear.push(`list "${row.title ?? ''}" is left out of Google's lists, and Google did not say whether it is gone: ${errorText(e)}`)
    }
  }
  for (const staleId of staleIds) {
    const { error: detachError } = await supabase.rpc('detach_tasks_from_deleted_google_list', {
      p_google_tasklist_id: staleId, p_user_id: userId,
    })
    if (detachError) throw detachError
  }
  if (staleIds.length) {
    const { error: deleteError } = await supabase.from('google_task_lists').delete().in('id', staleIds).eq('user_id', userId)
    if (deleteError) throw deleteError
  }

  return mirror
}

// google task id → local task id for every task already linked to Google:
// resolves `parent` without a query per task (and across runs — an
// incremental read's parent may have synced long ago). Paged: PostgREST
// returns at most 1,000 rows.
async function loadLinkedTaskIds(userId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('tasks').select('id, google_task_id')
      .eq('user_id', userId).not('google_task_id', 'is', null)
      .order('id').range(from, from + 999)
    if (error) throw error
    for (const row of (data ?? []) as AnyRecord[]) out.set(row.google_task_id, row.id)
    if (!data || data.length < 1000) return out
  }
}

/** Tasks on Google that this app's own outbox made and hasn't linked yet (a create whose answer or whose save never
 *  came): the outbox links them, so a pull must not bring them in as new ones. Read after the list, never before: a
 *  create sent in between has its row by then. */
async function madeByOutbox(userId: string): Promise<(rt: AnyRecord) => boolean> {
  const { data, error } = await supabase.from('google_tasks_outbox').select('payload').eq('user_id', userId).eq('operation', 'create')
  if (error) throw error
  const payloads = ((data ?? []) as AnyRecord[]).map(r => (r.payload ?? {}) as AnyRecord)
  const sent = payloads.map(createSentOf).filter((s): s is CreateSent => !!s)
  const ids = new Set(payloads.map(p => (p.created_remote_task as AnyRecord | undefined)?.id).filter(Boolean))
  return rt => ids.has(rt.id) || sent.some(s => isTaskSent(rt, s))
}

async function upsertOne(rt: AnyRecord, userId: string, googleTasklistLocalId: string | null, parentLocalId: string | null): Promise<string | null> {
  const { data, error } = await supabase.rpc('upsert_task_from_google', {
    p_google_task_id: rt.id, p_title: typeof rt.title === 'string' ? rt.title : '', p_notes: rt.notes ?? null,
    p_due_date: googleDueToDate(rt.due), p_status: rt.status,
    p_google_updated_at: rt.updated ?? null, p_google_tasklist_id: googleTasklistLocalId,
    p_parent_task_id: parentLocalId,
    p_completed_at: rt.completed ?? null, p_google_etag: rt.etag ?? null,
    p_google_position: rt.position ?? null, p_google_web_view_link: rt.webViewLink ?? null,
    p_google_hidden: rt.hidden ?? false, p_google_deleted: rt.deleted ?? false,
    p_user_id: userId,
    p_google_links: Array.isArray(rt.links) ? rt.links : null,
  })
  if (error) throw error
  return data as string | null
}

interface PullResult {
  imported:   number
  added:      number
  /** Lists that could not be mirrored or read: they hold the watermark back. */
  listErrors: AnyRecord
  /** Single tasks that failed: reported, but they don't hold the watermark
   *  back — a task that always fails would otherwise freeze every later run,
   *  and the daily full read retries it anyway. */
  taskErrors: string[]
}

// Per-list and per-task isolation: one list that can't be read, or one task
// whose write fails, no longer stops the rest (a single failing task used to
// end its whole list's run, every run).
async function pullTasks(token: Access, userId: string, plan: GoogleTasksPullPlan): Promise<PullResult> {
  const mirror = await syncGoogleTaskLists(token, userId)
  const result: PullResult = { imported: 0, added: 0, listErrors: { ...mirror.errors }, taskErrors: [...mirror.unclear] }
  const linked = await loadLinkedTaskIds(userId)

  for (const list of mirror.rows) {
    try {
      // A list new to the mirror is read in full, whatever the plan.
      const updatedMin = plan.mode === 'incremental' && !mirror.newIds.has(list.id) ? plan.updatedMin : undefined
      const remoteTasks = await listTasks(token, list.google_id, updatedMin)

      // Pass 1: every task, with its parent when that is already known.
      const parentLater: AnyRecord[] = []
      const ours = remoteTasks.some(rt => !linked.has(rt?.id) && !rt?.deleted) ? await madeByOutbox(userId) : () => false
      for (const rt of remoteTasks) {
        try {
          // Without its id or its status it is not a task: nothing here is changed for it (an empty status read as "open").
          if (!hasGoogleId(rt) || (!rt.deleted && rt.status !== 'needsAction' && rt.status !== 'completed')) throw unreadableAnswer('Google Tasks')
          if (!linked.has(rt.id) && ours(rt)) continue
          const parentLocalId = rt.parent ? linked.get(rt.parent) : null
          const isNew = !linked.has(rt.id)
          const localId = await upsertOne(rt, userId, list.id, parentLocalId ?? null)
          if (!localId) continue
          result.imported++
          if (isNew) result.added++
          linked.set(rt.id, localId)
          if (rt.parent && parentLocalId === undefined) parentLater.push(rt)
        } catch (e) {
          result.taskErrors.push(`task ${rt?.id}: ${errorText(e)}`)
        }
      }
      // Pass 2: children whose parent came in during pass 1. A parent that
      // still isn't known is left alone — never cleared on a lookup miss.
      for (const rt of parentLater) {
        const parentLocalId = linked.get(rt.parent)
        if (!parentLocalId) continue
        const { error } = await supabase.rpc('set_task_parent_from_google', {
          p_task_id: linked.get(rt.id), p_parent_task_id: parentLocalId, p_user_id: userId,
        })
        if (error) result.taskErrors.push(`task ${rt.id} parent: ${errorText(error)}`)
      }
    } catch (e) {
      result.listErrors[list.google_id] = errorText(e)
    }
  }
  return result
}

/** Readable text for anything thrown — a supabase-js error is a plain object
 *  with a `message`, not always an Error. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return String(e)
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

// ── Handler ──────────────────────────────────────────────────────────────────
// 212: the service refused the stored sign-in — a notice under the bell (and a push, as the owner chose). The database
// builds it from the service code alone (no text, no URL) and writes at most one a day while an unread one is there.
// Best effort: a failure here never changes the answer.
async function notifySignInFailed(db: ReturnType<typeof createClient>, userId: string): Promise<void> {
  const { error } = await db.rpc('notify_service_problem', { p_user: userId, p_service: 'google' })
  if (error) console.error(`google-tasks-sync: the sign-in notice was not written (${error.code ?? 'error'})`)
}

// The platform stops a run at 150 s. No call to Google lasts past RUN_MS, and the outbox leaves the pull its share, so
// the run always gets to write its outcome.
const RUN_MS = 120_000
const DRAIN_MS = 60_000

Deno.serve(async (req) => {
  const started = Date.now()
  const cors = corsHeaders(req.headers.get('origin'))
  const jsonHeaders = { ...cors, 'Content-Type': 'application/json' }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: cors })

  const secret = Deno.env.get('GOOGLE_TASKS_SYNC_SECRET')
  const syncSecretHeader = req.headers.get('x-sync-secret')
  let userId: string | null = null
  if (secret && await sameSecret(syncSecretHeader ?? '', secret)) {
    userId = Deno.env.get('HEVY_USER_ID') ?? null
  } else {
    const authHeader = req.headers.get('authorization') ?? ''
    const { data: { user } } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''))
    userId = user?.id ?? null
    if (userId && !(await isAppUser(userId))) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: jsonHeaders })
  }
  if (!userId) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: jsonHeaders })

  const options = await req.json().catch(() => ({})) as AnyRecord
  const forceFull = options?.full === true
  const force = options?.force === true

  const syncedAt = new Date().toISOString()
  const { data: prevState } = await supabase.from('google_tasks_sync_state').select('*').eq('user_id', userId).maybeSingle()
  const prevError = String((prevState as AnyRecord | null)?.last_error ?? '')

  // Writes the run's outcome. last_full_sync_at exists only once migration
  // 145 ran: a write that names it is retried without it, so the rest of the
  // state (the watermark above all) is never lost to an older schema.
  async function recordState(patch: AnyRecord) {
    const row = { user_id: userId, ...patch, updated_at: syncedAt }
    let { error } = await supabase.from('google_tasks_sync_state').upsert(row, { onConflict: 'user_id' })
    if (error && 'last_full_sync_at' in row && (error.code === '42703' || error.code === 'PGRST204')) {
      const { last_full_sync_at: _unused, ...older } = row
      void _unused
      ;({ error } = await supabase.from('google_tasks_sync_state').upsert(older, { onConflict: 'user_id' }))
    }
    if (error) console.error(`google-tasks-sync: sync state not saved: ${error.message}`)
  }
  // Developer → Errors gets a message once, not every 20 minutes while the
  // same problem lasts (last_error still carries it on every run).
  async function logOnce(message: string, context: AnyRecord) {
    if (prevError.includes(message)) return
    await supabase.from('app_error_logs').insert({ user_id: userId, message: `google-tasks-sync: ${message}`, context }).then(() => {}, () => {})
  }
  async function fail(status: number, error: string, reconnect = false) {
    await recordState({ last_error: error, last_error_at: syncedAt })
    await logOnce(error, { reconnect })
    return new Response(JSON.stringify({ error, reconnect_required: reconnect }), { status, headers: jsonHeaders })
  }

  const { data: tokenRow, error: tokenRowError } = await supabase.from('user_calendar_tokens').select('refresh_token').eq('user_id', userId).maybeSingle()
  if (tokenRowError) return fail(500, `could not read the stored Google sign-in: ${tokenRowError.message}`)
  if (!tokenRow?.refresh_token) return fail(401, 'Google is not connected: use Connect Google in Settings → Subscriptions', true)

  // Full-scope refresh (no down-scoping needed — see the header comment).
  // Google keeps the refresh token when it renews, so asking again after a failure changes nothing there.
  let access: Access
  try {
    const answer = await callService('https://oauth2.googleapis.com/token', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: tokenRow.refresh_token,
        client_id:     Deno.env.get('GOOGLE_CLIENT_ID')!,
        client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
        grant_type:    'refresh_token',
      }),
    }, { service: 'Google', limitMs: 20_000, again: 'read' })
    if (!answer.ok) {
      let code: unknown
      try { code = (answer.json() as AnyRecord | null)?.error } catch { /* an error page: the status says enough */ }
      // invalid_grant: the stored sign-in was revoked or expired. A refresh
      // token dies after 7 days while the Google Cloud consent screen is in
      // Testing (docs/deploy-checklist.md). Nothing else means "sign in again".
      const reconnect = code === 'invalid_grant'
      if (reconnect) await notifySignInFailed(supabase, userId)
      return fail(reconnect ? 401 : 502, reconnect
        ? 'Google refused the stored sign-in (invalid_grant): reconnect Google in Settings → Subscriptions'
        : `${serviceFailure(answer).message}${typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? ` · ${code}` : ''}`, reconnect)
    }
    const { access_token } = (answer.json() ?? {}) as { access_token?: unknown }
    if (typeof access_token !== 'string' || !access_token) throw unreadableAnswer('Google')
    access = { bearer: access_token, until: started + RUN_MS }
  } catch (e) {
    return fail(502, errorText(e))
  }

  // Per-step isolation (the google-health-sync lesson: one failing step must
  // never blank out an otherwise-successful run) — drain and pull are
  // independent concerns, each recorded separately.
  const errors: AnyRecord = {}
  let drainResult = { drained: 0, failed: 0, left: 0 }
  let pull: PullResult = { imported: 0, added: 0, listErrors: {}, taskErrors: [] }
  const plan = googleTasksPullPlan(prevState as AnyRecord | null, Date.now(), forceFull)

  try { drainResult = await drainOutbox(access, userId, force, started + DRAIN_MS) }
  catch (e) { errors.drain = errorText(e) }

  try {
    pull = await pullTasks(access, userId, plan)
    if (Object.keys(pull.listErrors).length) errors.pull = pull.listErrors
  } catch (e) { errors.pull = errorText(e) }

  const errorKeys = Object.keys(errors)
  // The watermark only advances when the TASKS steps ran clean end-to-end. A
  // partial pull (one list failed) must NOT advance it — doing so would
  // silently skip that list's missed window forever, since the next run's
  // updatedMin starts from this run's timestamp regardless of what actually
  // got processed. (This differs from google-health-sync's per-metric
  // last_success_at, which advances on any partial success — safe there
  // because each metric's OWN watermark is really just "now", not a
  // precondition for correctly bounding the next fetch.)
  //
  // Single failed tasks (pull.taskErrors) are reported next to it
  // (partial_errors, last_error) but never hold it back: one task that always
  // fails would otherwise freeze it for good — the daily full read retries
  // that task anyway.
  const reported: AnyRecord = { ...errors }
  if (pull.taskErrors.length) reported.tasks = pull.taskErrors.slice(0, 5).concat(pull.taskErrors.length > 5 ? [`… ${pull.taskErrors.length - 5} more`] : [])
  const reportedKeys = Object.keys(reported)
  const lastError = reportedKeys.length ? describeProblems(reported) : null

  // Problems reach Developer → Errors too (last_error is on Settings →
  // Subscriptions): once per new message.
  if (lastError) await logOnce(lastError, { reported, mode: plan.mode })
  await recordState({
    ...(errorKeys.length === 0 ? { last_success_at: syncedAt } : {}),
    ...(errorKeys.length === 0 && plan.mode === 'full' ? { last_full_sync_at: syncedAt } : {}),
    last_error: lastError,
    last_error_at: lastError ? syncedAt : null,
  })

  const imported = pull.imported
  return new Response(JSON.stringify({
    ok: reportedKeys.length === 0, mode: plan.mode, drained: drainResult.drained, drain_failed: drainResult.failed,
    added: pull.added, imported, ...(reportedKeys.length ? { partial_errors: reported } : {}),
  }), { status: 200, headers: jsonHeaders })
})

// "Pull: …; Drain: …" for last_error — read by a person on Settings →
// Subscriptions, so plain text, not the JSON it used to be.
function describeProblems(reported: AnyRecord): string {
  const label: AnyRecord = { drain: 'Sending', pull: 'Reading lists', tasks: 'Tasks' }
  return Object.entries(reported).map(([key, value]) => {
    const text = typeof value === 'string' ? value
      : Array.isArray(value) ? value.join('; ')
      : Object.values(value as AnyRecord).map(String).join('; ')
    return `${label[key] ?? key}: ${text}`
  }).join(' · ').slice(0, 1000)
}
