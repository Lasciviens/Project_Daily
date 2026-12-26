import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.1'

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

// ── Inlined from the former _shared/hevySync.ts ─────────────────────────────
// Kept as a per-function copy because Supabase Dashboard deploys don't bundle
// sibling _shared/ files. If this Hevy upsert logic ever changes, update the
// copy in all four functions (hevy-sync / hevy-initial-sync /
// hevy-incremental-sync / hevy-api) by hand — from the import above to the
// end marker below; scripts/verify-hevy-api.cjs fails when they differ.
// Shared Hevy workout/routine → Supabase upsert logic. Was independently
// duplicated (upsert row → delete exercises → re-insert exercises+sets) across
// hevy-sync, hevy-initial-sync, hevy-incremental-sync and hevy-api.

export interface HevyWorkoutSet {
  index: number
  type: string
  weight_kg: number | null
  reps: number | null
  distance_meters: number | null
  duration_seconds: number | null
  rpe: number | null
  custom_metric: number | null
}

export interface HevyWorkoutExercise {
  index: number
  title: string
  notes: string | null
  exercise_template_id: string
  superset_id?: number | null
  supersets_id?: number | null
  sets: HevyWorkoutSet[]
}

export interface HevyWorkout {
  id: string
  title: string
  routine_id: string | null
  description: string | null
  start_time: string
  end_time: string
  updated_at: string
  created_at: string
  exercises: HevyWorkoutExercise[]
  /** Workout.media (the spec, 22.12.2026): images and videos, in display order. Checked by cleanWorkoutMedia. */
  media?: unknown
}

/** Stores the workout, its exercises and sets, and (243) its pictures: their kinds on the row, their addresses in hevy_workout_pictures. Says how many picture addresses it refused. */
export async function upsertWorkoutToDb(
  supabase: SupabaseClient,
  userId: string,
  workout: HevyWorkout,
) {
  const now = new Date().toISOString()

  // 1. Upsert workout row. Its pictures are written only when the answer carries a media list: an answer without
  //    one leaves the stored pictures alone, an empty list clears them. The row itself holds only their kinds
  //    (how many, which are video stills); the addresses go to hevy_workout_pictures, which the browser cannot read.
  const media = cleanWorkoutMedia(workout.media)
  const kinds = media.pictures?.map((p) => p.type)
  const row = {
    id: workout.id,
    user_id: userId,
    title: workout.title,
    routine_id: workout.routine_id,
    description: workout.description,
    start_time: workout.start_time,
    end_time: workout.end_time,
    hevy_updated_at: workout.updated_at,
    hevy_created_at: workout.created_at,
    synced_at: now,
  }
  let { error: workoutErr } = await supabase
    .from('hevy_workouts')
    .upsert(kinds ? { ...row, media_kinds: kinds } : row, { onConflict: 'id' })
  // Before migration 243 there is no media_kinds column (and no pictures table): store the rest.
  let picturesKnown = !!media.pictures
  if (workoutErr && kinds && isMissingColumn(workoutErr, 'media_kinds')) {
    picturesKnown = false
    ;({ error: workoutErr } = await supabase.from('hevy_workouts').upsert(row, { onConflict: 'id' }))
  }
  if (workoutErr) throw workoutErr
  // The count only: never an address, never the workout's id.
  if (media.refused > 0) console.warn(`hevy: ${media.refused} picture address(es) of a workout not stored (not a picture on Hevy's own picture host)`)
  // The addresses. A failure here never fails the workout: the row then says "never read" (no frames are drawn
  // for pictures that are not there) and the next read of the workout tries again. The log names the error's code
  // only: a database error's detail can hold the row, and so the address.
  if (picturesKnown && media.pictures) {
    try {
      await replaceWorkoutPictures(supabase, userId, workout.id, media.pictures)
    } catch (err) {
      console.warn(`hevy: a workout's pictures not stored (${(err as { code?: string } | null)?.code ?? 'error'})`)
      await supabase.from('hevy_workouts').update({ media_kinds: null }).eq('id', workout.id).eq('user_id', userId)
    }
  }

  // 2. Delete existing exercises for this workout
  const { error: delErr } = await supabase
    .from('hevy_workout_exercises')
    .delete()
    .eq('hevy_workout_id', workout.id)
    .eq('user_id', userId)
  if (delErr) throw delErr

  // 3. Insert exercises and their sets
  for (const exercise of workout.exercises ?? []) {
    const { data: insertedExercise, error: exErr } = await supabase
      .from('hevy_workout_exercises')
      .insert({
        user_id: userId,
        hevy_workout_id: workout.id,
        exercise_template_id: exercise.exercise_template_id,
        index: exercise.index,
        title: exercise.title,
        notes: exercise.notes,
        supersets_id: exercise.superset_id ?? exercise.supersets_id ?? null,
      })
      .select('id')
      .single()
    if (exErr) throw exErr

    if ((exercise.sets ?? []).length > 0) {
      const { error: setsErr } = await supabase
        .from('hevy_sets')
        .insert(
          exercise.sets.map((s) => ({
            user_id: userId,
            hevy_exercise_id: (insertedExercise as { id: string }).id,
            exercise_template_id: exercise.exercise_template_id,
            index: s.index,
            type: s.type,
            weight_kg: s.weight_kg,
            reps: s.reps,
            distance_meters: s.distance_meters,
            duration_seconds: s.duration_seconds,
            rpe: s.rpe,
            custom_metric: s.custom_metric,
          })),
        )
      if (setsErr) throw setsErr
    }
  }

  // A planned session this workout fulfils is marked done and linked to it
  // by the database itself (migration 141, trigger on hevy_workouts) — for
  // every writer, never a future plan, and nothing is deleted.
  return { pictures_refused: media.refused }
}

export interface HevyRoutineSet {
  index: number
  type: string
  weight_kg: number | null
  reps: number | null
  rep_range: { start: number; end: number } | null
  distance_meters: number | null
  duration_seconds: number | null
  rpe: number | null
  custom_metric: number | null
}

export interface HevyRoutineExercise {
  index: number
  title: string
  notes: string | null
  rest_seconds: number | null
  exercise_template_id: string
  superset_id?: number | null
  supersets_id?: number | null
  sets: HevyRoutineSet[]
}

export interface HevyRoutine {
  id: string
  title: string
  folder_id: string | null
  notes: string | null
  updated_at: string
  created_at: string
  exercises: HevyRoutineExercise[]
}

export async function upsertRoutineToDb(
  supabase: SupabaseClient,
  userId: string,
  routine: HevyRoutine,
) {
  const now = new Date().toISOString()

  // 1. Upsert routine row
  const { error: routineErr } = await supabase
    .from('hevy_routines')
    .upsert(
      {
        id: routine.id,
        user_id: userId,
        folder_id: routine.folder_id,
        title: routine.title,
        notes: routine.notes,
        hevy_updated_at: routine.updated_at,
        hevy_created_at: routine.created_at,
        synced_at: now,
      },
      { onConflict: 'id' },
    )
  if (routineErr) throw routineErr

  // 2. Delete existing exercises for this routine
  const { error: delErr } = await supabase
    .from('hevy_routine_exercises')
    .delete()
    .eq('hevy_routine_id', routine.id)
    .eq('user_id', userId)
  if (delErr) throw delErr

  // 3. Insert exercises and their sets
  for (const exercise of routine.exercises ?? []) {
    const { data: insertedExercise, error: exErr } = await supabase
      .from('hevy_routine_exercises')
      .insert({
        user_id: userId,
        hevy_routine_id: routine.id,
        exercise_template_id: exercise.exercise_template_id,
        index: exercise.index,
        title: exercise.title,
        notes: exercise.notes,
        rest_seconds: exercise.rest_seconds,
        supersets_id: exercise.superset_id ?? exercise.supersets_id ?? null,
      })
      .select('id')
      .single()
    if (exErr) throw exErr

    if ((exercise.sets ?? []).length > 0) {
      const { error: setsErr } = await supabase
        .from('hevy_routine_sets')
        .insert(
          exercise.sets.map((s) => ({
            user_id: userId,
            hevy_routine_exercise_id: (insertedExercise as { id: string }).id,
            index: s.index,
            type: s.type,
            weight_kg: s.weight_kg,
            reps: s.reps,
            rep_range_start: s.rep_range?.start ?? null,
            rep_range_end: s.rep_range?.end ?? null,
            distance_meters: s.distance_meters,
            duration_seconds: s.duration_seconds,
            rpe: s.rpe,
            custom_metric: s.custom_metric,
          })),
        )
      if (setsErr) throw setsErr
    }
  }
}

// ── Exercise templates and the account (migration 154) ─────────────────────
// Field shapes are Hevy's published OpenAPI (checked 14.10.2026; no live
// sample was read — docs/integrations/hevy.md). Each value is checked where it
// enters; one that isn't what the spec says is stored as unknown (NULL) or the
// row is skipped, never guessed.

export interface HevyTemplateRow {
  id: string
  title: string
  type: string
  primary_muscle_group: string | null
  secondary_muscle_groups: string[]
  is_custom: boolean
  /** Hevy's own picture of the exercise; null when it has none. */
  thumbnail_url: string | null
}

// Template ids: 8 hex characters for Hevy's library ("D04AC939"), a UUID in
// the spec's example; POST /v1/exercise_templates answers a number.
const HEVY_TEMPLATE_ID = /^[A-Za-z0-9_-]{1,64}$/
// The same rule as migration 154's CHECK: an http(s) URL without spaces.
const HEVY_IMAGE_URL = /^https?:\/\/\S+$/i

export function hevyTemplateId(v: unknown): string | null {
  const s = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v
  return typeof s === 'string' && HEVY_TEMPLATE_ID.test(s) ? s : null
}

/** A JSON object (an array too, as `typeof` says): each field is read and checked on its own. */
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

/** One ExerciseTemplate, or null when it has no usable id, title or type. */
export function cleanExerciseTemplate(raw: unknown): HevyTemplateRow | null {
  if (!isRecord(raw)) return null
  const id = hevyTemplateId(raw.id)
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  const type = typeof raw.type === 'string' ? raw.type.trim() : ''
  if (!id || !title || !type) return null
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const thumb = text(raw.thumbnail_url)
  const secondary = Array.isArray(raw.secondary_muscle_groups)
    ? [...new Set(raw.secondary_muscle_groups.map(text).filter((m: string | null): m is string => !!m))]
    : []
  return {
    id, title, type,
    primary_muscle_group: text(raw.primary_muscle_group),
    secondary_muscle_groups: secondary as string[],
    is_custom: raw.is_custom === true,
    thumbnail_url: thumb && thumb.length <= 2048 && HEVY_IMAGE_URL.test(thumb) ? thumb : null,
  }
}

// A column added by a migration that hasn't run (42703 from Postgres,
// PGRST204 from PostgREST's schema cache).
function isMissingColumn(error: { code?: string; message?: string } | null, column: string): boolean {
  return (error?.code === '42703' || error?.code === 'PGRST204') && String(error?.message ?? '').includes(column)
}

/** Stores templates and their secondary muscles: one upsert, one delete and
 *  one insert for the whole batch (the library is a few hundred rows). */
export async function upsertExerciseTemplatesToDb(
  supabase: SupabaseClient,
  userId: string,
  templates: HevyTemplateRow[],
) {
  if (templates.length === 0) return
  const now = new Date().toISOString()
  const rows = templates.map((t) => ({
    id: t.id, user_id: userId, title: t.title, type: t.type,
    primary_muscle_group: t.primary_muscle_group, is_custom: t.is_custom,
    thumbnail_url: t.thumbnail_url, synced_at: now,
  }))
  let { error } = await supabase.from('hevy_exercise_templates').upsert(rows, { onConflict: 'id' })
  // Before migration 154 there is no thumbnail_url: store the rest.
  if (error && isMissingColumn(error, 'thumbnail_url')) {
    ;({ error } = await supabase.from('hevy_exercise_templates')
      .upsert(rows.map(({ thumbnail_url: _t, ...r }) => { void _t; return r }), { onConflict: 'id' }))
  }
  if (error) throw error

  const { error: delErr } = await supabase
    .from('hevy_exercise_template_muscles')
    .delete()
    .eq('user_id', userId)
    .in('exercise_template_id', templates.map((t) => t.id))
  if (delErr) throw delErr
  const muscles = templates.flatMap((t) => t.secondary_muscle_groups.map((mg) => ({
    user_id: userId, exercise_template_id: t.id, muscle_group: mg,
  })))
  if (muscles.length > 0) {
    const { error: insErr } = await supabase.from('hevy_exercise_template_muscles').insert(muscles)
    if (insErr) throw insErr
  }
}

/** The owner's Hevy key, and when the run that uses it must have ended: no call starts after it, none lasts past it. */
export interface HevyAccess { key: string; until: number }

// One read's limit, its second try included.
const HEVY_READ_MS = 15_000

/** Asks Hevy, with the key in its header. `redirect: 'error'`: the key rides in a custom header, which a followed
 *  redirect would carry to another host. Every call to Hevy in the four functions goes through here. */
export function askHevy(path: string, hevy: HevyAccess, init: RequestInit = {}, again?: ServiceCall['again'], limitMs = HEVY_READ_MS): Promise<ServiceAnswer> {
  return callService(`https://api.hevyapp.com${path}`, {
    ...init,
    headers: { 'api-key': hevy.key, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    redirect: 'error',
  }, { service: 'Hevy', limitMs, until: hevy.until, again })
}

/** One read: Hevy's JSON, or a 404 (`data` null) for the caller to judge. Down, busy, too slow, a refused key, a page
 *  that is no JSON: each throws a ServiceError that says so in plain words. */
export async function hevyGetJson(path: string, hevy: HevyAccess): Promise<{ status: number; data: unknown }> {
  const answer = await askHevy(path, hevy)
  if (answer.status === 404) return { status: 404, data: null }
  if (!answer.ok) throw serviceFailure(answer, 'API key')
  return { status: answer.status, data: answer.json() }
}

/** GET /v1/exercise_templates/{id}. The spec answers the template itself; a
 *  wrapped { exercise_template } (or a one-element array) is tolerated.
 *  null when Hevy has no such template (404) or sent something else. */
export async function fetchExerciseTemplateById(id: string, hevy: HevyAccess): Promise<HevyTemplateRow | null> {
  const { status, data } = await hevyGetJson(`/v1/exercise_templates/${encodeURIComponent(id)}`, hevy)
  if (status === 404) return null
  const raw = isRecord(data) ? data.exercise_template ?? data : data
  return cleanExerciseTemplate(Array.isArray(raw) ? raw[0] : raw)
}

/** Templates the given workouts name that aren't stored yet (a custom
 *  exercise made in the Hevy app since the last library read): each is
 *  fetched by id and stored. One that Hevy can't return is skipped (it is
 *  tried again with the next workout that names it). Returns how many came. */
export async function ensureExerciseTemplates(
  supabase: SupabaseClient,
  userId: string,
  workouts: Array<{ exercises?: Array<{ exercise_template_id?: unknown }> }>,
  hevy: HevyAccess,
): Promise<number> {
  const wanted = [...new Set(workouts.flatMap((w) => (w?.exercises ?? []).map((e) => hevyTemplateId(e?.exercise_template_id)))
    .filter((id): id is string => !!id))]
  if (wanted.length === 0) return 0
  const known = new Set<string>()
  for (let i = 0; i < wanted.length; i += 100) {
    const { data, error } = await supabase.from('hevy_exercise_templates').select('id')
      .eq('user_id', userId).in('id', wanted.slice(i, i + 100))
    if (error) throw error
    for (const r of (data ?? []) as Array<{ id: string }>) known.add(r.id)
  }
  const found: HevyTemplateRow[] = []
  for (const id of wanted) {
    if (known.has(id)) continue
    try {
      const t = await fetchExerciseTemplateById(id, hevy)
      if (t) found.push(t)
    } catch (err) {
      console.warn(`hevy template ${id} not fetched: ${(err as Error).message}`)
    }
  }
  await upsertExerciseTemplatesToDb(supabase, userId, found)
  return found.length
}

export type HevyWeightUnit = 'kg' | 'lbs'
export type HevyDistanceUnit = 'kilometers' | 'miles'
export interface HevyUserInfo {
  username: string | null
  weight_unit: HevyWeightUnit | null
  distance_unit: HevyDistanceUnit | null
  is_pro: boolean | null
}

/** GET /v1/user/info answers { data: UserInfo }; a bare UserInfo is tolerated. */
export function cleanUserInfo(body: unknown): HevyUserInfo | null {
  const raw = isRecord(body) ? body.data ?? body : body
  if (!isRecord(raw) || Array.isArray(raw)) return null
  const username = typeof raw.username === 'string' && raw.username.trim() ? raw.username.trim().slice(0, 200) : null
  const info: HevyUserInfo = {
    username,
    weight_unit: raw.weight_unit === 'kg' || raw.weight_unit === 'lbs' ? raw.weight_unit : null,
    distance_unit: raw.distance_unit === 'kilometers' || raw.distance_unit === 'miles' ? raw.distance_unit : null,
    is_pro: typeof raw.is_pro === 'boolean' ? raw.is_pro : null,
  }
  // Not one field as the spec describes it: another shape, not an account.
  return Object.values(info).every((v) => v === null) ? null : info
}

/** GET /v1/workouts/count answers { workout_count }. */
export function cleanWorkoutCount(body: unknown): number | null {
  const n = isRecord(body) ? body.workout_count : undefined
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null
}

/** Reads user info and the workout count and stores them in hevy_account
 *  (migration 154). Never throws: the sync it follows has already
 *  succeeded. A read that fails stores why (last_error, last_error_at —
 *  a status or "unexpected shape", never a header or a key), keeps the
 *  facts it already had, and says so in `error`; a good read clears it. */
export async function refreshHevyAccount(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
): Promise<{ ok: boolean; hevy_workout_count: number | null; error: string | null }> {
  const brief = (err: unknown) => String((err as Error)?.message ?? err ?? 'unknown error').slice(0, 120)
  const problems: string[] = []
  const row: Record<string, unknown> = { user_id: userId }
  let count: number | null = null
  try {
    const info = await hevyGetJson('/v1/user/info', hevy)
    const answered = info.status !== 404
    const user = answered ? cleanUserInfo(info.data) : null
    if (user) Object.assign(row, user, { synced_at: new Date().toISOString() })
    else problems.push(answered ? 'user info: unexpected shape' : `user info: Hevy answered ${info.status}`)
  } catch (err) {
    problems.push(`user info: ${brief(err)}`)
  }
  try {
    // Taken before the request: the app compares the count with the
    // workouts Hevy created up to this moment.
    const checkedAt = new Date().toISOString()
    const counted = await hevyGetJson('/v1/workouts/count', hevy)
    const answered = counted.status !== 404
    count = answered ? cleanWorkoutCount(counted.data) : null
    if (count != null) Object.assign(row, { hevy_workout_count: count, count_checked_at: checkedAt })
    else problems.push(answered ? 'count: unexpected shape' : `count: Hevy answered ${counted.status}`)
  } catch (err) {
    problems.push(`count: ${brief(err)}`)
  }
  const error = problems.length > 0 ? problems.join('; ').slice(0, 300) : null
  Object.assign(row, { last_error: error, last_error_at: error ? new Date().toISOString() : null })
  try {
    const { error: dbErr } = await supabase.from('hevy_account').upsert(row, { onConflict: 'user_id' })
    if (dbErr) throw dbErr
  } catch (err) {
    console.warn(`hevy account not stored: ${brief(err)}`)
    return { ok: false, hevy_workout_count: count, error: error ?? `not stored: ${brief(err)}` }
  }
  if (error) console.warn(`hevy account not read: ${error}`)
  return { ok: error === null, hevy_workout_count: count, error }
}

/** This many rows stored here while Hevy lists none at all is read as an outage, not as "all deleted". */
export const HEVY_EMPTY_HERE = 3

/** One page of a Hevy list: the rows under `key` and how many pages there are (null when this answer does not say). An
 *  answer without that list is a failure, never "no rows". */
export async function hevyPage(path: string, key: string, page: number, pageSize: number, hevy: HevyAccess): Promise<{ items: unknown[]; pageCount: number | null }> {
  const { status, data } = await hevyGetJson(`${path}${path.includes('?') ? '&' : '?'}page=${page}&pageSize=${pageSize}`, hevy)
  // Past the last page some lists answer 404 ("Page not found") instead of an empty list. Whether this page is past the
  // last one, hevyListAll knows.
  if (status === 404 && page > 1) return { items: [], pageCount: null }
  const body: Record<string, unknown> = isRecord(data) ? data : {}
  if (status === 404) throw new ServiceError('Hevy', 'rejected', 'Hevy did not accept the request (HTTP 404)', 404)
  if (!Array.isArray(body[key])) throw unreadableAnswer('Hevy')
  const count = Number(body.page_count ?? NaN)
  return { items: body[key] as unknown[], pageCount: Number.isFinite(count) ? count : null }
}

/** A list with a page missing in the middle. What it left out may still be in Hevy, so nobody may prune by it or move a
 *  cursor past it. */
export class HevyListStopped extends ServiceError {
  constructor() { super('Hevy', 'unreadable', 'Hevy’s list stopped early — try again in a few minutes') }
}

/** Every page of a Hevy list: the ONE place that knows when such a list ends. The number of pages is the most Hevy named
 *  on any page (a smaller number later on never ends the list), and an empty page or a 404 before the last one throws
 *  HevyListStopped. So a caller that is told `complete` has read everything. `complete` is false only when Hevy listed
 *  nothing at all and did not say how many pages there are. */
export async function hevyListAll(
  path: string,
  key: string,
  pageSize: number,
  hevy: HevyAccess,
  onPage: (items: unknown[]) => Promise<void>,
): Promise<{ complete: boolean; total: number }> {
  let total = 0
  let pages: number | null = null
  for (let page = 1; page <= 1000; page++) {
    const { items, pageCount } = await hevyPage(path, key, page, pageSize, hevy)
    if (pageCount !== null) pages = Math.max(pages ?? 0, pageCount)
    if (items.length === 0) {
      if (pages !== null && pages > 1 && page <= pages) throw new HevyListStopped()
      return { complete: pages !== null || page > 1, total }
    }
    await onPage(items)
    total += items.length
    if (pages !== null && page >= pages) return { complete: true, total }
  }
  throw new HevyListStopped()
}

/** Every routine folder, page by page (at most 10 per page), stored. */
export async function syncAllRoutineFolders(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
): Promise<number> {
  const { total } = await hevyListAll('/v1/routine_folders', 'routine_folders', 10, hevy, async (items) => {
    const now = new Date().toISOString()
    const rows = items
      .filter((f): f is { id: number; title: string } =>
        isRecord(f) && typeof f.id === 'number' && Number.isSafeInteger(f.id) && f.id > 0 && typeof f.title === 'string')
      .map((f) => ({ id: f.id, user_id: userId, title: f.title, synced_at: now }))
    if (rows.length === 0) return
    const { error } = await supabase.from('hevy_routine_folders').upsert(rows, { onConflict: 'id' })
    if (error) throw error
  })
  return total
}

/** Hevy's whole exercise library (custom exercises included), 100 per page. */
export async function syncAllExerciseTemplates(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
): Promise<number> {
  let stored = 0
  await hevyListAll('/v1/exercise_templates', 'exercise_templates', 100, hevy, async (items) => {
    const templates = items.map(cleanExerciseTemplate).filter((t): t is HevyTemplateRow => !!t)
    await upsertExerciseTemplatesToDb(supabase, userId, templates)
    stored += templates.length
  })
  return stored
}
// ── Pinned notes and workout pictures (migration 243) ──────────────────────
// Shapes are Hevy's published OpenAPI as read on 22.12.2026 (PinnedNote,
// WorkoutMedia); no live sample was read (docs/integrations/hevy.md). A
// picture address comes from an outside service and ends up in an <img src>:
// it is checked here where it enters, by the database's own check
// (hevy_picture_url_ok), on its way out of hevy-api and again by the app
// before it is drawn (hevyPictures.ts). A workout's picture addresses are
// stored only in a table the service role alone reads: the browser's
// database rights are also the assistant's (the lead's decision, 22.12.2026).
// A body measurement's progress picture (BodyMeasurement.picture_url) is not
// read at all: the owner's decision, 22.12.2026.

/** The one host Hevy's spec shows its pictures on (every example of media.url and media.thumbnail_url). */
const HEVY_PICTURE_HOST = 'd2l9nsnmtah87f.cloudfront.net'
/** Path and query: plain URL characters only (243's check says the same). */
const HEVY_PICTURE_PATH = /^\/[A-Za-z0-9._~%/+=&?-]+$/
const HEVY_PICTURE_URL_MAX = 2048

/** A picture address that may be stored and shown: https on Hevy's own
 *  picture host and nothing else. It is taken apart, each part is tested,
 *  and the address is built again from the parts: only a text equal to the
 *  one built here passes (never a prefix test on a URL). null otherwise. */
export function cleanHevyPictureUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > HEVY_PICTURE_URL_MAX) return null
  let u: URL
  try { u = new URL(v) } catch { return null }
  if (u.protocol !== 'https:' || u.hostname !== HEVY_PICTURE_HOST || u.port !== '' || u.username !== '' || u.password !== '' || u.hash !== '') return null
  const rest = `${u.pathname}${u.search}`
  if (!HEVY_PICTURE_PATH.test(rest)) return null
  const built = `https://${HEVY_PICTURE_HOST}${rest}`
  return built === v ? built : null
}

export interface HevyWorkoutPicture { type: 'image' | 'video'; picture_url: string }
/** The spec allows a workout 3 images and videos; 243's check allows 10. */
const HEVY_MEDIA_MAX = 10

/** Workout.media as it is kept: an image's address, a video's still (its
 *  thumbnail_url; the video itself is not stored), in Hevy's order.
 *  `pictures` is null when the answer carries no media list. `refused`
 *  counts the entries left out (another type, no still, an address that is
 *  not on Hevy's picture host, more than 10). */
export function cleanWorkoutMedia(raw: unknown): { pictures: HevyWorkoutPicture[] | null; refused: number } {
  if (!Array.isArray(raw)) return { pictures: null, refused: 0 }
  const pictures: HevyWorkoutPicture[] = []
  let refused = 0
  for (const m of raw) {
    const entry = isRecord(m) ? m : {}
    const type = entry.type
    if (type !== 'image' && type !== 'video') { refused++; continue }
    const url = cleanHevyPictureUrl(type === 'image' ? entry.url : entry.thumbnail_url)
    if (!url || pictures.length >= HEVY_MEDIA_MAX) { refused++; continue }
    pictures.push({ type, picture_url: url })
  }
  return { pictures, refused }
}

/** One workout's picture addresses in hevy_workout_pictures (243; only the
 *  service role reads it), replaced whole, in Hevy's order: each written over
 *  its own place, then the places past the last one deleted. Never delete
 *  first and insert after: the webhook and a Sync can store the same workout
 *  at once, and the second insert then failed on the first one's rows. */
export async function replaceWorkoutPictures(
  supabase: SupabaseClient,
  userId: string,
  workoutId: string,
  pictures: HevyWorkoutPicture[],
) {
  if (pictures.length > 0) {
    const now = new Date().toISOString()
    const { error } = await supabase.from('hevy_workout_pictures').upsert(pictures.map((p, index) => ({
      user_id: userId, workout_id: workoutId, index, type: p.type, picture_url: p.picture_url, synced_at: now,
    })), { onConflict: 'user_id,workout_id,index' })
    if (error) throw error
  }
  const { error } = await supabase.from('hevy_workout_pictures').delete()
    .eq('user_id', userId).eq('workout_id', workoutId).gte('index', pictures.length)
  if (error) throw error
}

export interface HevyPinnedNoteRow {
  id: string
  exercise_template_id: string
  content: string
  hevy_created_at: string | null
}
/** PostPinnedNoteRequestBody.content's maxLength in the spec. */
const HEVY_NOTE_MAX = 10000

/** One PinnedNote, or null when it is not what the spec describes. The
 *  words are the owner's own: kept as typed, never trimmed or cut. */
export function cleanPinnedNote(raw: unknown): HevyPinnedNoteRow | null {
  if (!isRecord(raw) || Array.isArray(raw)) return null
  const id = typeof raw.id === 'string' && HEVY_TEMPLATE_ID.test(raw.id) ? raw.id : null
  const templateId = hevyTemplateId(raw.exercise_template_id)
  const content = typeof raw.content === 'string' && /\S/.test(raw.content) && !raw.content.includes('\u0000')
    && [...raw.content].length <= HEVY_NOTE_MAX ? raw.content : null
  if (!id || !templateId || content === null) return null
  const at = typeof raw.created_at === 'string' ? Date.parse(raw.created_at) : NaN
  return { id, exercise_template_id: templateId, content, hevy_created_at: Number.isNaN(at) ? null : new Date(at).toISOString() }
}

/** One column of every stored row of the account, 1,000 at a time (PostgREST's cap). */
async function storedValues(
  supabase: SupabaseClient,
  table: string,
  column: string,
  userId: string,
): Promise<string[]> {
  const out: string[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(column).eq('user_id', userId).order(column).range(from, from + 999)
    if (error) throw error
    const rows = (data ?? []) as unknown as Array<Record<string, unknown>>
    for (const r of rows) out.push(String(r[column]))
    if (rows.length < 1000) return out
  }
}

/** Every note pinned to an exercise template (GET /v1/pinned_notes, 100 a
 *  page), stored. After a COMPLETE listing the stored notes Hevy no longer
 *  lists are deleted: a note deleted in Hevy leaves here with the next sync.
 *  Nothing is deleted after an incomplete listing, one with a row that has no
 *  id, or an empty one while several notes are here (`kept` says how many, and
 *  `acceptEmpty` is the owner's answer that they should go); a note Hevy lists
 *  in a shape this app can't read is still listed, so its stored copy stays. */
export async function syncAllPinnedNotes(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  acceptEmpty = false,
): Promise<{ stored: number; complete: boolean; kept: number }> {
  const seen = new Set<string>()
  const listed = new Set<string>()
  let allNamed = true
  const { complete: whole } = await hevyListAll('/v1/pinned_notes', 'pinned_notes', 100, hevy, async (items) => {
    const now = new Date().toISOString()
    for (const n of items) {
      if (isRecord(n) && typeof n.id === 'string') listed.add(n.id)
      else allNamed = false
    }
    const byId = new Map<string, HevyPinnedNoteRow>()
    for (const n of items.map(cleanPinnedNote)) if (n) byId.set(n.id, n)
    if (byId.size === 0) return
    const { error } = await supabase.from('hevy_pinned_notes')
      .upsert([...byId.values()].map((n) => ({ ...n, user_id: userId, synced_at: now })), { onConflict: 'user_id,id' })
    if (error) throw error
    for (const id of byId.keys()) seen.add(id)
  })
  const complete = whole && allNamed
  if (!complete) return { stored: seen.size, complete, kept: 0 }
  const here = await storedValues(supabase, 'hevy_pinned_notes', 'id', userId)
  if (listed.size === 0 && here.length >= HEVY_EMPTY_HERE && !acceptEmpty) return { stored: 0, complete: false, kept: here.length }
  const gone = here.filter((id) => !listed.has(id))
  for (let i = 0; i < gone.length; i += 100) {
    const { error } = await supabase.from('hevy_pinned_notes').delete().eq('user_id', userId).in('id', gone.slice(i, i + 100))
    if (error) throw error
  }
  return { stored: seen.size, complete, kept: 0 }
}

// ── End of the shared Hevy block (scripts/verify-hevy-api.cjs compares the four copies) ──

const ALLOWED_ORIGINS = ['https://lasciviens.github.io', 'http://localhost:5173']

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}

// ---------------------------------------------------------------------------
// Hevy API helper
// ---------------------------------------------------------------------------
class HevyApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

// No call to Hevy lasts past RUN_MS (the platform stops a run at 150 s); what comes after it is the database's. A
// write is waited for longer than a read: cut off, it may have been saved all the same.
const RUN_MS = 120_000
const HEVY_WRITE_MS = 40_000

/** Hevy's own reason for not taking a request ("… is not allowed"), cut short: it names the field to correct. */
function hevyReason(answer: ServiceAnswer): string {
  try {
    const said = (answer.json() as { error?: unknown; message?: unknown } | null)
    const text = typeof said?.error === 'string' ? said.error : typeof said?.message === 'string' ? said.message : ''
    return text ? `: ${text.replace(/\s+/g, ' ').slice(0, 200)}` : ''
  } catch { return '' }
}

/**
 * One call to Hevy. A write is sent once (again only when Hevy was busy and did nothing). When its answer is lost it may
 * be saved in Hevy all the same: a new workout, routine, exercise or folder sent again would be a second one, so the
 * error says to press Sync first, which brings it in when it is there. An update replaces the whole thing, so sending
 * it again is harmless.
 */
async function hevyRequest(
  method: string,
  path: string,
  hevy: HevyAccess,
  body?: unknown,
  /** What to add when the answer is lost and the write may have worked. */
  lost = method === 'POST' ? ' It may be saved in Hevy already: press Sync before saving it again.' : '',
) {
  let answer: ServiceAnswer
  try {
    answer = await askHevy(path, hevy, { method, body: body ? JSON.stringify(body) : undefined }, method === 'GET' ? 'read' : 'busy', method === 'GET' ? HEVY_READ_MS : HEVY_WRITE_MS)
  } catch (err) {
    throw new HevyApiError(502, `${(err as Error).message}${err instanceof ServiceError && err.maybeDone && lost ? `.${lost}` : ''}`)
  }
  if (!answer.ok) {
    const failure = serviceFailure(answer, 'API key')
    throw new HevyApiError(answer.status, `${failure.message}${failure.kind === 'rejected' ? hevyReason(answer) : ''}${failure.maybeDone && lost ? `.${lost}` : ''}`)
  }
  // Tolerant parse: some Hevy write endpoints return 2xx with an EMPTY body
  // (live-verified on PUT /v1/body_measurements/{date}) — res.json() on that
  // throws "Unexpected end of JSON input" AFTER the write already succeeded,
  // so the UI reported an error for a save that actually worked (and the
  // local DB upsert after this call never ran). Callers that need a body
  // (create/update routine) still get real JSON when Hevy sends one.
  // A read has no such excuse: what isn't JSON is a failure.
  if (method === 'GET') return answer.json() as Record<string, unknown> | null
  try {
    return answer.json() as Record<string, unknown> | null
  } catch {
    return null
  }
}

/** A create Hevy took without sending the new id back: it is there, so it comes with Sync, not with a second save. */
const noIdBack = (what: string) => new Error(`Hevy took the ${what} but sent no id back: press Sync to bring it in, don't save it again`)

// Hevy responses are inconsistent: an entity may come back directly, wrapped
// as { routine: {...} }, or wrapped as an array { routine: [ {...} ] }.
// Normalize all three shapes to a single entity object.
function unwrapEntity<T = unknown>(data: unknown, key: string): T {
  const v = isRecord(data) ? data[key] ?? data : data
  return (Array.isArray(v) ? v[0] : v) as T
}

// ---------------------------------------------------------------------------
// Action handlers
// ---------------------------------------------------------------------------
// Hevy's POST/PUT /v1/workouts accept exactly these keys (published OpenAPI,
// checked 2026-09-27) and 400 on anything else ("… is not allowed"):
//   workout:  title, description, start_time, end_time, is_private, exercises
//   exercise: exercise_template_id, superset_id, notes, sets
//   set:      type, weight_kg, reps, distance_meters, duration_seconds, custom_metric, rpe
// No routine_id, no index/title. The web form already builds this shape
// (routineForm.workoutFormToPayload); this whitelist is the belt-and-braces
// guard so no caller can send a key Hevy rejects.
const WORKOUT_KEYS = ['title', 'description', 'start_time', 'end_time', 'is_private'] as const
const WORKOUT_SET_KEYS = ['type', 'weight_kg', 'reps', 'distance_meters', 'duration_seconds', 'custom_metric', 'rpe'] as const

// The exercises and sets as the browser sends them: each value is passed on as it is (Hevy refuses one it doesn't take).
type SentSet = Record<string, unknown> | null | undefined
type SentExercise = ({ sets?: SentSet[] } & Record<string, unknown>) | null | undefined

function sanitizeWorkoutBody(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of WORKOUT_KEYS) if (payload?.[k] !== undefined) out[k] = payload[k]
  out.exercises = ((payload?.exercises ?? []) as SentExercise[]).map((ex) => ({
    exercise_template_id: ex?.exercise_template_id,
    superset_id:          ex?.superset_id ?? ex?.supersets_id ?? null,
    notes:                ex?.notes ?? null,
    sets: (ex?.sets ?? []).map((set) => {
      const o: Record<string, unknown> = {}
      for (const k of WORKOUT_SET_KEYS) o[k] = set?.[k] ?? null
      if (o.type == null) o.type = 'normal'
      return o
    }),
  }))
  return out
}

async function handleCreateWorkout(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: Record<string, unknown>,
) {
  const data = await hevyRequest('POST', '/v1/workouts', hevy, { workout: sanitizeWorkoutBody(payload) })
  const workout = unwrapEntity<HevyWorkout>(data, 'workout')
  if (!workout?.id) throw noIdBack('workout')
  await upsertWorkoutToDb(supabase, userId, workout)
  await ensureTemplatesQuietly(supabase, userId, [workout], hevy)
  return { workout_id: workout.id }
}

/** An id that joins Hevy's address: Hevy's own letters, digits, `_` and `-`, so it can never lead to another endpoint. */
function pathId(v: unknown, action: string): string {
  if (typeof v !== 'string' || !HEVY_TEMPLATE_ID.test(v)) throw new Error(`payload.id is required for ${action} (an id from Hevy)`)
  return v
}

const pathIdOrNull = (v: unknown): string | null => (typeof v === 'string' && HEVY_TEMPLATE_ID.test(v) ? v : null)

async function handleUpdateWorkout(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: Record<string, unknown>,
) {
  const workoutId = pathId(payload.id, 'update_workout')
  // id belongs in the URL only — Hevy rejects it inside the request body
  const { id: _id, ...workoutBody } = payload
  void _id
  const data = await hevyRequest('PUT', `/v1/workouts/${workoutId}`, hevy, { workout: sanitizeWorkoutBody(workoutBody) })
  const workout = unwrapEntity<HevyWorkout>(data, 'workout')
  if (!workout?.id) throw new Error('Hevy returned no workout id from update_workout')
  await upsertWorkoutToDb(supabase, userId, workout)
  await ensureTemplatesQuietly(supabase, userId, [workout], hevy)
  return { ok: true }
}

// The workout is saved in Hevy and here already: a template that can't be
// fetched now arrives with the next Sync, so it never fails the save.
async function ensureTemplatesQuietly(
  supabase: SupabaseClient,
  userId: string,
  workouts: HevyWorkout[],
  hevy: HevyAccess,
) {
  try {
    await ensureExerciseTemplates(supabase, userId, workouts, hevy)
  } catch (err) {
    console.warn(`hevy-api: exercise templates not checked: ${(err as Error).message}`)
  }
}

// Hevy rejects `rep_range: null` on a set (it must be a { start, end } object
// or absent). Defensive belt-and-suspenders: drop any null rep_range from every
// set before sending, so no caller can trigger the 400 — without ever touching
// a real range object.
function stripNullRepRange(payload: unknown): void {
  for (const ex of (payload as { exercises?: SentExercise[] } | null | undefined)?.exercises ?? []) {
    for (const set of ex?.sets ?? []) {
      if (set && set.rep_range == null && 'rep_range' in set) delete set.rep_range
    }
  }
}

async function handleCreateRoutine(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: unknown,
) {
  stripNullRepRange(payload)
  const data = await hevyRequest('POST', '/v1/routines', hevy, { routine: payload })
  const routine = unwrapEntity<HevyRoutine>(data, 'routine')
  if (!routine?.id) throw noIdBack('routine')
  await upsertRoutineToDb(supabase, userId, routine)
  return { routine_id: routine.id }
}

async function handleUpdateRoutine(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: Record<string, unknown>,
) {
  const routineId = pathId(payload.id, 'update_routine')
  // id belongs in the URL only — Hevy rejects it inside the request body.
  // folder_id is also rejected on update ("not allowed") — only valid on create.
  const { id: _id, folder_id: _folderId, ...routineBody } = payload
  void _id; void _folderId
  stripNullRepRange(routineBody)
  const data = await hevyRequest('PUT', `/v1/routines/${routineId}`, hevy, { routine: routineBody })
  const routine = unwrapEntity<HevyRoutine>(data, 'routine')
  if (!routine?.id) throw new Error('Hevy returned no routine id from update_routine')
  await upsertRoutineToDb(supabase, userId, routine)
  return { ok: true }
}

// --- targets into a routine: start (pure; verify-hevy-targets runs this part as it stands) ---
/**
 * One exercise's weights, a working set each, in order; null leaves that set as it is. With `expect` (Undo) the exercise is
 * touched only while Hevy still has exactly those weights, and null then means "no weight".
 */
interface TargetExercise { exercise_template_id: string; weights: (number | null)[]; expect?: (number | null)[] }

/** The targets as the app sends them, checked: ids that are Hevy's, weights a person can lift. */
function readTargets(v: unknown): TargetExercise[] {
  const bad = () => new Error('payload.exercises is not a list of targets')
  const kilos = (list: unknown): (number | null)[] => {
    if (!Array.isArray(list) || list.length === 0 || list.length > 30) throw bad()
    return list.map((kg: unknown) => {
      if (kg === null) return null
      if (typeof kg !== 'number' || !Number.isFinite(kg) || kg < 0 || kg > 1000) throw bad()
      return kg
    })
  }
  if (!Array.isArray(v) || v.length === 0 || v.length > 60) throw bad()
  return v.map((ex: unknown) => {
    const e = ex as { exercise_template_id?: unknown; weights?: unknown; expect?: unknown } | null
    if (typeof e?.exercise_template_id !== 'string' || !HEVY_TEMPLATE_ID.test(e.exercise_template_id)) throw bad()
    const weights = kilos(e.weights), expect = e.expect === undefined ? undefined : kilos(e.expect)
    if (expect && expect.length !== weights.length) throw bad()
    return { exercise_template_id: e.exercise_template_id, weights, ...(expect ? { expect } : {}) }
  })
}

interface FreshSet { index?: number; type?: string | null; weight_kg?: number | null; reps?: number | null; rep_range?: { start?: number | null; end?: number | null } | null; distance_meters?: number | null; duration_seconds?: number | null; custom_metric?: number | null }
interface FreshExercise { index?: number; exercise_template_id: string; superset_id?: number | null; rest_seconds?: number | null; notes?: string | null; pinned_notes?: { content?: string | null }[] | null; sets?: FreshSet[] | null }
interface FreshRoutine { title: string; notes?: string | null; exercises?: FreshExercise[] | null }
/** A routine's exercise as Hevy takes it back. */
type SentRoutineExercise = ReturnType<typeof asRead>[number]
const isWorking = (s: { type: string }) => s.type === 'normal' || s.type === 'failure'

/**
 * A routine's exercises as Hevy has them now, in the shape its POST and PUT take. A PUT replaces the whole routine, so
 * everything read goes back as it was: order, rest, supersets, notes (each on its own, never the joined text), warm-ups and
 * drop sets.
 */
function asRead(routine: FreshRoutine) {
  return [...routine.exercises ?? []].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((ex) => {
    const sets = [...ex.sets ?? []].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((s) => {
      const range = s.rep_range && (s.rep_range.start != null || s.rep_range.end != null) ? s.rep_range : null
      return {
        type: s.type ?? 'normal', weight_kg: s.weight_kg ?? null, reps: range ? null : s.reps ?? null,
        distance_meters: s.distance_meters ?? null, duration_seconds: s.duration_seconds ?? null, custom_metric: s.custom_metric ?? null,
        ...(range ? { rep_range: range } : {}),
      }
    })
    const pinned = Array.isArray(ex.pinned_notes) ? ex.pinned_notes.flatMap((n) => (n?.content ? [{ content: n.content }] : [])) : null
    return {
      exercise_template_id: ex.exercise_template_id, superset_id: ex.superset_id ?? null, rest_seconds: ex.rest_seconds ?? null,
      ...(pinned ? { pinned_notes: pinned } : { notes: ex.notes ?? null }), sets,
    }
  })
}

/** The body of a PUT. The routine's own note is not in Hevy's answer (its spec, 25.12.2026): sent only when it is, never as "none". */
const bodyOf = (routine: FreshRoutine, exercises: SentRoutineExercise[]) =>
  ({ title: routine.title, ...(routine.notes !== undefined ? { notes: routine.notes } : {}), exercises })

/** How many times each exercise is in a routine. */
function timesIn(routine: FreshRoutine): Map<string, number> {
  const times = new Map<string, number>()
  for (const ex of routine.exercises ?? []) times.set(ex.exercise_template_id, (times.get(ex.exercise_template_id) ?? 0) + 1)
  return times
}

/**
 * A routine as Hevy has it now, with the weights in it: only the working sets' weight changes. Never the reps: they are the
 * plan, and the progress engine reads it from this routine. An exercise is left as it is, and named, when it is gone, has
 * another number of working sets by now, was changed since (`expect`), or is in the routine twice: the engine has one target
 * for it, and which of the two it is for would be a guess.
 */
function routineWithTargets(routine: FreshRoutine, targets: TargetExercise[]) {
  const targetOf = new Map(targets.map((t) => [t.exercise_template_id, t]))
  const times = timesIn(routine)
  const changed: { exercise_template_id: string; before: (number | null)[]; after: (number | null)[] }[] = []
  const skipped: { exercise_template_id: string; why: 'sets' | 'gone' | 'twice' | 'changed' }[] = []
  for (const id of targetOf.keys()) if (times.get(id) !== 1) skipped.push({ exercise_template_id: id, why: times.has(id) ? 'twice' : 'gone' })
  let same = 0
  const exercises = asRead(routine)
  for (const ex of exercises) {
    const target = times.get(ex.exercise_template_id) === 1 ? targetOf.get(ex.exercise_template_id) : undefined
    if (!target) continue
    const { weights, expect } = target
    const working = ex.sets.filter(isWorking)
    const before = working.map((s) => s.weight_kg)
    if (working.length !== weights.length) skipped.push({ exercise_template_id: ex.exercise_template_id, why: 'sets' })
    else if (expect && expect.some((kg, i) => kg !== before[i])) skipped.push({ exercise_template_id: ex.exercise_template_id, why: 'changed' })
    else {
      working.forEach((s, i) => { s.weight_kg = expect ? weights[i] : weights[i] ?? s.weight_kg })
      const after = working.map((s) => s.weight_kg)
      if (after.some((kg, i) => kg !== before[i])) changed.push({ exercise_template_id: ex.exercise_template_id, before, after })
      else same++
    }
  }
  return { body: bodyOf(routine, exercises), changed, skipped, same }
}
// --- targets into a routine: end ---

// --- a short version, and one change to a routine: start (pure; verify-short-session runs this part as it stands, after the one above) ---
/** What the short version keeps of one exercise: its first `sets` working sets, each with its weight (null: the routine's own). */
interface KeptExercise { exercise_template_id: string; sets: number; weights: (number | null)[] }

/** The kept exercises as the app sends them, checked: each once, as many weights as sets. */
function readKept(v: unknown): KeptExercise[] {
  const bad = () => new Error('payload.exercises is not a list of exercises to keep')
  if (!Array.isArray(v)) throw bad()
  if (v.some((ex: unknown) => !isRecord(ex) || (ex as { expect?: unknown }).expect !== undefined)) throw bad()
  const kept = readTargets(v).map(({ exercise_template_id, weights }, i) => ({ exercise_template_id, weights, sets: (v[i] as { sets?: unknown }).sets as number }))
  if (kept.some((ex) => ex.sets !== ex.weights.length) || new Set(kept.map((ex) => ex.exercise_template_id)).size !== kept.length) throw bad()
  return kept
}

/** An exercise's sets up to its `n`-th working set and the drop sets right after that one. So the warm-ups before a kept
 *  set stay, and a drop set stays or goes with the working set it follows. */
function firstSets<S extends { type: string }>(sets: readonly S[], n: number): S[] {
  let working = 0
  const next = sets.findIndex((s) => { if (isWorking(s)) working++; return working > n })
  if (next < 0) return [...sets]
  // Warm-ups between the last kept set and the next one belong to the next.
  let end = next
  while (end > 0 && sets[end - 1].type === 'warmup') end--
  return sets.slice(0, end)
}

/** How a short version's routine in Hevy is known, besides its id (isStillShort). */
const SHORT_NAME = ' · short'

/**
 * The short version of a routine as Hevy has it now: the kept exercises in its own order, each with its first sets and
 * those weights; rest, rep ranges and notes as in the routine. A superset partner left alone is no superset. An exercise
 * that is gone, or in the routine twice, is left out and named.
 */
function shortVersion(routine: FreshRoutine, kept: readonly KeptExercise[]) {
  const times = timesIn(routine), keep = new Map(kept.map((k) => [k.exercise_template_id, k]))
  const skipped = kept.filter((k) => times.get(k.exercise_template_id) !== 1)
    .map((k) => ({ exercise_template_id: k.exercise_template_id, why: times.has(k.exercise_template_id) ? 'twice' as const : 'gone' as const }))
  const exercises = asRead(routine).flatMap((ex) => {
    const k = times.get(ex.exercise_template_id) === 1 ? keep.get(ex.exercise_template_id) : undefined
    if (!k) return []
    const sets = firstSets(ex.sets, k.sets)
    sets.filter(isWorking).forEach((s, i) => { s.weight_kg = k.weights[i] ?? s.weight_kg })
    // A POST takes no null in a range (a PUT does): an open end is left out.
    for (const s of sets) if (s.rep_range) s.rep_range = Object.fromEntries(Object.entries(s.rep_range).filter(([, n]) => n != null))
    return [{ ...ex, sets }]
  })
  const partners = new Map<number, number>()
  for (const ex of exercises) if (ex.superset_id !== null) partners.set(ex.superset_id, (partners.get(ex.superset_id) ?? 0) + 1)
  for (const ex of exercises) if (ex.superset_id !== null && partners.get(ex.superset_id) === 1) ex.superset_id = null
  return { body: { title: `${routine.title}${SHORT_NAME}`, exercises }, skipped }
}

/** One change to a routine, on a tap: an exercise's rest, its place, one working set more, or (its Undo) that set gone again. */
type RoutineChange = { exercise_template_id: string } & (
  | { kind: 'rest'; seconds: number; expect?: number | null }
  | { kind: 'move'; to: number; expect?: number }
  | { kind: 'add_set'; expect?: number }
  | { kind: 'drop_last_set'; expect_sets: number })

function readChange(v: unknown): RoutineChange {
  const bad = () => new Error('payload.change is not a change to a routine')
  if (!isRecord(v)) throw bad()
  const whole = (x: unknown, from: number, to: number): number => {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < from || x > to) throw bad()
    return x
  }
  const { kind, exercise_template_id: id, expect } = v
  if (typeof id !== 'string' || !HEVY_TEMPLATE_ID.test(id)) throw bad()
  if (kind === 'rest') return { kind, exercise_template_id: id, seconds: whole(v.seconds, 30, 600), ...(expect === undefined ? {} : { expect: expect === null ? null : whole(expect, 0, 86_400) }) }
  if (kind === 'move') return { kind, exercise_template_id: id, to: whole(v.to, 0, 99), ...(expect === undefined ? {} : { expect: whole(expect, 0, 99) }) }
  if (kind === 'add_set') return { kind, exercise_template_id: id, ...(expect === undefined ? {} : { expect: whole(expect, 1, 98) }) }
  if (kind === 'drop_last_set') return { kind, exercise_template_id: id, expect_sets: whole(v.expect_sets, 2, 99) }
  throw bad()
}

/**
 * A routine as Hevy has it now, with that one change in it; everything else goes back as it was read. `before`: the old
 * rest, the old place, or the old number of working sets. `why`: nothing was changed, because the exercise is gone, is in
 * the routine twice, is not what the caller expected any more, is held by a superset, or is so already.
 */
function routineWithChange(routine: FreshRoutine, change: RoutineChange) {
  const exercises = asRead(routine)
  const not = (why: 'gone' | 'twice' | 'changed' | 'superset' | 'same', before: number | null = null) => ({ body: null, changed: false as const, before, why })
  const done = (before: number | null, list = exercises) => ({ body: bodyOf(routine, list), changed: true as const, before })
  const times = timesIn(routine).get(change.exercise_template_id)
  if (times !== 1) return not(times ? 'twice' : 'gone')
  const at = exercises.findIndex((ex) => ex.exercise_template_id === change.exercise_template_id), ex = exercises[at]
  if (change.kind === 'rest') {
    const before = ex.rest_seconds
    if (before === change.seconds) return not('same', before)
    if (change.expect !== undefined && change.expect !== before) return not('changed', before)
    ex.rest_seconds = change.seconds
    return done(before)
  }
  if (change.kind === 'move') {
    if (ex.superset_id !== null) return not('superset', at)
    if (change.to === at) return not('same', at)
    if ((change.expect !== undefined && change.expect !== at) || change.to >= exercises.length) return not('changed', at)
    const list = exercises.filter((_, i) => i !== at), left = list[change.to - 1]?.superset_id ?? null
    // A place between two partners would pull their superset apart.
    if (left !== null && left === list[change.to]?.superset_id) return not('superset', at)
    list.splice(change.to, 0, ex)
    return done(at, list)
  }
  const working = ex.sets.filter(isWorking), before = working.length, last = ex.sets.lastIndexOf(working[before - 1])
  if (change.kind === 'add_set') {
    // `expect`: a second tap after a lost answer finds one set more, and adds none.
    if (before === 0 || (change.expect !== undefined && change.expect !== before)) return not('changed', before)
    ex.sets.splice(last + 1, 0, { ...ex.sets[last] })
    return done(before)
  }
  if (before !== change.expect_sets) return not('changed', before)
  ex.sets.splice(last, 1)
  return done(before)
}
// --- a short version, and one change to a routine: end ---

/** A routine as Hevy has it now, whole: everything in it is written back, so an answer that lacks a part would remove that part. */
async function freshRoutine(hevy: HevyAccess, routineId: string): Promise<{ stored: HevyRoutine; fresh: FreshRoutine }> {
  const fresh = unwrapEntity<HevyRoutine>(await hevyRequest('GET', `/v1/routines/${routineId}`, hevy), 'routine')
  if (fresh?.id !== routineId || typeof fresh.title !== 'string' || !Array.isArray(fresh.exercises)
    || !fresh.exercises.every((ex) => typeof ex?.exercise_template_id === 'string' && Array.isArray(ex.sets))) throw new Error('Hevy sent the routine only in part: nothing was changed')
  return { stored: fresh, fresh: fresh as unknown as FreshRoutine }
}

/** The changed routine back into Hevy, and Hevy's answer stored here. `what` names the change in an error, with its verb. */
async function putRoutine(supabase: SupabaseClient, userId: string, hevy: HevyAccess, routineId: string, body: unknown, [what, is]: [string, 'is' | 'are']) {
  let saved: HevyRoutine
  try {
    saved = unwrapEntity<HevyRoutine>(await hevyRequest('PUT', `/v1/routines/${routineId}`, hevy, { routine: body }), 'routine')
  } catch (err) {
    // A refusal (4xx) changed nothing. Anything else is a lost answer: the change may be there all the same.
    if (err instanceof HevyApiError && err.status >= 400 && err.status < 500) throw err
    throw new HevyApiError(502, `${(err as Error).message}. The ${what} may be in Hevy already: press Sync (Training → Log), then look here`)
  }
  if (saved?.id !== routineId) throw new Error(`Hevy took the ${what} but sent nothing back: press Sync (Training → Log)`)
  try {
    await upsertRoutineToDb(supabase, userId, saved)
  } catch (err) {
    console.error(`hevy-api: ${what} sent, not stored: ${(err as { message?: string }).message}`)
    throw new Error(`The ${what} ${is} in Hevy, but could not be stored here: press Sync (Training → Log)`, { cause: err })
  }
}

/** The app's weights for the next session, written into its routine (owner, 25.12.2026: "Go for 1 and 3"), on a tap. */
async function handleSendTargets(supabase: SupabaseClient, userId: string, hevy: HevyAccess, payload: Record<string, unknown>) {
  const routineId = pathId(payload.id, 'send_targets')
  const targets = readTargets(payload.exercises)
  const { stored, fresh } = await freshRoutine(hevy, routineId)
  const { body, changed, skipped, same } = routineWithTargets(fresh, targets)
  // Already there: what this app holds may be older, so it is stored all the same.
  if (changed.length === 0) await upsertRoutineToDb(supabase, userId, stored)
  else await putRoutine(supabase, userId, hevy, routineId, body, ['new weights', 'are'])
  return { changed, skipped, same }
}

/** One change to a routine in Hevy (its rest, an exercise's place, a set more), on a tap. */
async function handleChangeRoutine(supabase: SupabaseClient, userId: string, hevy: HevyAccess, payload: Record<string, unknown>) {
  const routineId = pathId(payload.id, 'change_routine')
  const change = readChange(payload.change)
  const { stored, fresh } = await freshRoutine(hevy, routineId)
  const { body, ...answer } = routineWithChange(fresh, change)
  if (!answer.changed) await upsertRoutineToDb(supabase, userId, stored)
  else await putRoutine(supabase, userId, hevy, routineId, body, ['change', 'is'])
  return answer
}

/** Whether the routine an earlier short version went into may be written over: false when it was deleted in the Hevy app.
 *  One that no longer has a short version's name is somebody's own by now, so it stops here and nothing is written. */
async function isStillShort(hevy: HevyAccess, id: string, title: string): Promise<boolean> {
  let there: { id?: unknown; title?: unknown } | null
  try {
    there = unwrapEntity(await hevyRequest('GET', `/v1/routines/${id}`, hevy), 'routine')
  } catch (err) {
    if (err instanceof HevyApiError && err.status === 404) return false
    throw err
  }
  if (there?.id !== id || typeof there.title !== 'string') throw new Error('Hevy sent the short version only in part: nothing was changed')
  if (there.title.trim().endsWith(SHORT_NAME)) return true
  throw new Error(`In Hevy the short version is called “${there.title}” now, so nothing was written over. Name it “${title}” again, or make a copy and delete it, then send again.`)
}

/**
 * A short version of a session (owner, 26.12.2026: "Do rest as well"), on a tap: its own routine in Hevy, made the first
 * time and written over after that, so the real routine is never touched. Which routine it was made from, and since when, is
 * kept in training_short_sends (249): the database reads a workout done from it as the real routine's. The copy here
 * of the short routine comes with Sync; no screen shows it.
 */
async function handleSendShort(supabase: SupabaseClient, userId: string, hevy: HevyAccess, payload: Record<string, unknown>) {
  const sourceId = pathId(payload.id, 'send_short')
  const kept = readKept(payload.exercises)
  const sends = () => supabase.from('training_short_sends').select('short_routine_id').eq('user_id', userId)
  const [last, itself] = await Promise.all([sends().order('sent_at', { ascending: false }).limit(1), sends().eq('short_routine_id', sourceId).limit(1)])
  if (last.error || itself.error) throw last.error ?? itself.error
  if ((itself.data ?? []).length > 0) throw new Error('This is the short version already')
  const { body, skipped } = shortVersion((await freshRoutine(hevy, sourceId)).fresh, kept)
  if (body.exercises.length === 0) throw new Error('None of these exercises can be taken from the routine in Hevy: press Sync (Training → Log)')

  const sentAt = new Date().toISOString()
  let id = pathIdOrNull((last.data as { short_routine_id: string }[] | null)?.[0]?.short_routine_id)
  if (id && !(await isStillShort(hevy, id, body.title))) id = null
  if (id) {
    try {
      await hevyRequest('PUT', `/v1/routines/${id}`, hevy, { routine: body }, ` “${body.title}” may be in Hevy already: send it again before you start it.`)
    } catch (err) {
      // Deleted in the Hevy app: made again.
      if (!(err instanceof HevyApiError && err.status === 404)) throw err
      id = null
    }
  }
  const made = !id
  if (!id) {
    const saved = unwrapEntity<{ id?: unknown; title?: unknown } | null>(await hevyRequest('POST', '/v1/routines', hevy, { routine: { ...body, folder_id: null } },
      ` “${body.title}” may be in Hevy already: if you see it there, delete it, then send again.`), 'routine')
    // Kept only when the answer is the routine just sent: this id is written over next time.
    id = typeof saved?.title === 'string' && saved.title.trim() === body.title.trim() && saved.id !== sourceId ? pathIdOrNull(saved.id) : null
  }
  const again = made ? 'delete it there, then send again' : 'send it again before you start it'
  if (!id) throw new Error(`Hevy took “${body.title}” but sent no id back: ${again}`)
  // Without this line a workout done from it would be nobody's session.
  const problem = await saveFirmly(() => supabase.from('training_short_sends').insert({ user_id: userId, short_routine_id: id, source_routine_id: sourceId, sent_at: sentAt }))
  if (problem) {
    console.error(`hevy-api: short version sent, not noted: ${(problem as { message?: string }).message}`)
    throw new Error(`“${body.title}” is in Hevy, but could not be noted here: ${again}`)
  }
  return { title: body.title, skipped }
}

async function handleUpsertBodyMeasurement(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: Record<string, unknown>,
) {
  // Joins Hevy's address: a real calendar day and nothing else.
  const date = payload.date
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
    throw new Error('payload.date is required for upsert_body_measurement (YYYY-MM-DD)')
  }

  const MEASUREMENT_KEYS = [
    'weight_kg', 'lean_mass_kg', 'fat_percent', 'neck_cm', 'shoulder_cm',
    'chest_cm', 'left_bicep_cm', 'right_bicep_cm', 'left_forearm_cm',
    'right_forearm_cm', 'abdomen_cm', 'waist_cm', 'hips_cm', 'left_thigh_cm',
    'right_thigh_cm', 'left_calf_cm', 'right_calf_cm',
  ] as const

  // MERGE semantics (real data-loss bug this fixes): Hevy's PUT replaces the
  // WHOLE day's measurement ("all fields are overwritten; omitted fields are
  // set to null" — its OpenAPI), and the old DB upsert wrote
  // `payload.X ?? null` for every column — so a partial save (e.g. just
  // tapping the weight suggestion chip and hitting Save) silently WIPED the
  // other values already recorded for that date, both in Hevy and locally.
  // Now: load what's stored for the date and overlay the caller's fields:
  //   key absent  → keep the stored value
  //   key = null  → clear it (the user emptied the field)
  //   key = n     → set it
  // If that read FAILS the save stops — merging onto "nothing stored" would
  // replace the whole day with only the provided fields (the same data loss).
  const { data: existing, error: readErr } = await supabase
    .from('hevy_body_measurements')
    .select('*')
    .eq('user_id', userId)
    .eq('date', date)
    .maybeSingle()
  if (readErr) throw new Error(`Couldn't read the stored measurement for ${date}, so nothing was saved: ${readErr.message}`)

  const merged: Record<string, number | null> = {}
  for (const key of MEASUREMENT_KEYS) {
    const has = Object.prototype.hasOwnProperty.call(payload, key)
    const provided = (payload as Record<string, unknown>)[key]
    if (!has || provided === undefined) {
      merged[key] = (existing?.[key] as number | null) ?? null
    } else if (provided === null) {
      merged[key] = null
    } else {
      const n = Number(provided)
      if (provided === '' || !Number.isFinite(n) || n < 0) throw new Error(`Invalid value for ${key}`)
      merged[key] = n
    }
  }

  // Hevy 400s on ANY null field ("Expected number, received null") — nulls
  // must be OMITTED from the request body, not sent (live-verified; this was
  // why every save used to fail). An omitted field is stored as null.
  // Our columns end in "_cm"; Hevy's OpenAPI names seven of them without it
  // (PutBodyMeasurement / BodyMeasurement: abdomen, waist, hips, left_thigh,
  // right_thigh, left_calf, right_calf), so those are sent under its names.
  const HEVY_NAME: Record<string, string> = {
    abdomen_cm: 'abdomen', waist_cm: 'waist', hips_cm: 'hips',
    left_thigh_cm: 'left_thigh', right_thigh_cm: 'right_thigh', left_calf_cm: 'left_calf', right_calf_cm: 'right_calf',
  }
  const hevyBody: Record<string, number> = {}
  for (const [k, v] of Object.entries(merged)) {
    if (v !== null) hevyBody[HEVY_NAME[k] ?? k] = v
  }
  // Hevy has no DELETE for a body measurement, and an empty PUT isn't a
  // documented way to clear a day — refuse instead of leaving Hevy and the
  // local row disagreeing (the next Sync would bring the values back).
  if (Object.keys(hevyBody).length === 0) {
    throw new Error(existing
      ? "Hevy can't delete a whole day's measurement — keep at least one value, or delete the entry in the Hevy app."
      : 'Nothing to save — enter at least one value.')
  }
  // PUT is the live-verified write. Hevy's OpenAPI says PUT answers 404 when
  // it has no entry for the date and POST (409 when one exists) creates it —
  // so a 404 falls back to POST instead of failing a first-time save.
  try {
    await hevyRequest('PUT', `/v1/body_measurements/${date}`, hevy, hevyBody)
  } catch (err) {
    if (!(err instanceof HevyApiError) || err.status !== 404) throw err
    await hevyRequest('POST', '/v1/body_measurements', hevy, { date, ...hevyBody })
  }

  const now = new Date().toISOString()
  const { error: dbErr } = await supabase
    .from('hevy_body_measurements')
    .upsert(
      { user_id: userId, date, ...merged, updated_at: now },
      { onConflict: 'user_id,date' },
    )
  if (dbErr) throw dbErr

  return { ok: true }
}

// ---------------------------------------------------------------------------
// A workout's pictures — read from the database, never from Hevy
// ---------------------------------------------------------------------------
// hevy_workout_pictures (243) is readable by the service role only, so this
// action is the app's one way to an address: the owner's token, one workout
// at a time. Each stored address is checked again on its way out (the
// last-line guard): only a picture on Hevy's own picture host ever leaves,
// whatever the table holds. Nothing here is logged, and an error never
// repeats a value.

async function handleWorkoutPictures(
  supabase: SupabaseClient,
  userId: string,
  payload: Record<string, unknown>,
): Promise<{ pictures: HevyWorkoutPicture[] }> {
  const workoutId = payload.workout_id
  if (typeof workoutId !== 'string' || !HEVY_TEMPLATE_ID.test(workoutId)) throw new Error('payload.workout_id must be a workout id')
  const { data, error } = await supabase
    .from('hevy_workout_pictures')
    .select('index, type, picture_url')
    .eq('user_id', userId)
    .eq('workout_id', workoutId)
    .order('index')
    .limit(HEVY_MEDIA_MAX)
  if (error) throw new Error(`Couldn't read the workout's pictures (${error.code ?? 'error'})`)
  const pictures: HevyWorkoutPicture[] = []
  for (const r of (data ?? []) as Array<{ type?: unknown; picture_url?: unknown }>) {
    const url = cleanHevyPictureUrl(r.picture_url)
    if (url && (r.type === 'image' || r.type === 'video')) pictures.push({ type: r.type, picture_url: url })
  }
  return { pictures }
}

// ---------------------------------------------------------------------------
// Exercise history — GET /v1/exercise_history/{exerciseTemplateId}
// ---------------------------------------------------------------------------
// One entry per logged set (ExerciseHistoryEntry in Hevy's OpenAPI): the
// workout's id, title and times, the set's values and `set_type`. Read live,
// never stored: the app keeps its own sets in hevy_sets; this is Hevy's own
// record of one exercise, shown beside it.

const HISTORY_SET_TYPE = /^[a-z_]{1,32}$/

function isoParam(v: unknown, name: string): string | null {
  if (v == null || v === '') return null
  const d = typeof v === 'string' ? new Date(v) : null
  if (!d || Number.isNaN(d.getTime())) throw new Error(`payload.${name} must be a date`)
  // The spec's own format: "2024-01-01T00:00:00Z" (whole seconds).
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

const finiteOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const timeOrNull = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null)

function cleanHistoryEntry(e: unknown, templateId: string) {
  if (!isRecord(e)) return null
  if (typeof e.exercise_template_id === 'string' && e.exercise_template_id !== templateId) return null
  const workoutId = typeof e.workout_id === 'string' && e.workout_id ? e.workout_id : null
  const start = timeOrNull(e.workout_start_time)
  if (!workoutId || !start) return null
  return {
    workout_id: workoutId,
    workout_title: typeof e.workout_title === 'string' ? e.workout_title : '',
    workout_start_time: start,
    workout_end_time: timeOrNull(e.workout_end_time),
    weight_kg: finiteOrNull(e.weight_kg),
    reps: finiteOrNull(e.reps),
    distance_meters: finiteOrNull(e.distance_meters),
    duration_seconds: finiteOrNull(e.duration_seconds),
    rpe: finiteOrNull(e.rpe),
    custom_metric: finiteOrNull(e.custom_metric),
    set_type: typeof e.set_type === 'string' && HISTORY_SET_TYPE.test(e.set_type) ? e.set_type : null,
  }
}

async function handleExerciseHistory(hevy: HevyAccess, payload: Record<string, unknown>) {
  const templateId = hevyTemplateId(payload.exercise_template_id)
  if (!templateId) throw new Error('payload.exercise_template_id is required for exercise_history')
  const query = new URLSearchParams()
  const start = isoParam(payload.start_date, 'start_date')
  const end = isoParam(payload.end_date, 'end_date')
  if (start) query.set('start_date', start)
  if (end) query.set('end_date', end)
  const qs = query.toString()
  const data = await hevyRequest('GET', `/v1/exercise_history/${encodeURIComponent(templateId)}${qs ? `?${qs}` : ''}`, hevy)
  // The spec answers { exercise_history: [...] }; a bare array is tolerated.
  const list = Array.isArray(data?.exercise_history) ? data.exercise_history as unknown[] : Array.isArray(data) ? data as unknown[] : null
  if (!list) throw unreadableAnswer('Hevy')
  const sets = list.map((e) => cleanHistoryEntry(e, templateId)).filter((e) => e !== null)
  return { exercise_history: sets, skipped: list.length - sets.length }
}

// ---------------------------------------------------------------------------
// Create a custom exercise — POST /v1/exercise_templates, then GET it by id
// ---------------------------------------------------------------------------
// The enums are Hevy's OpenAPI (14.10.2026): CustomExerciseType,
// EquipmentCategory, MuscleGroup. A hand-mirrored copy of
// src/features/training/hevyEnums.ts — scripts/verify-hevy-api.cjs compares them.
const HEVY_EXERCISE_TYPES = ['weight_reps', 'reps_only', 'bodyweight_reps', 'bodyweight_assisted_reps', 'duration', 'weight_duration', 'distance_duration', 'short_distance_weight']
const HEVY_EQUIPMENT = ['none', 'barbell', 'dumbbell', 'kettlebell', 'machine', 'plate', 'resistance_band', 'suspension', 'other']
const HEVY_MUSCLE_GROUPS = ['abdominals', 'shoulders', 'biceps', 'triceps', 'forearms', 'quadriceps', 'hamstrings', 'calves', 'glutes', 'abductors', 'adductors', 'lats', 'upper_back', 'traps', 'lower_back', 'chest', 'cardio', 'neck', 'full_body', 'other']
const HEVY_TITLE_MAX = 100

function oneOf(v: unknown, list: string[], name: string): string {
  if (typeof v !== 'string' || !list.includes(v)) throw new Error(`payload.${name} must be one of Hevy's values`)
  return v
}

function hevyTitle(v: unknown): string {
  const title = typeof v === 'string' ? v.trim() : ''
  if (!title || title.length > HEVY_TITLE_MAX) throw new Error(`A title of 1–${HEVY_TITLE_MAX} characters is required`)
  return title
}

async function handleCreateExerciseTemplate(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: Record<string, unknown>,
) {
  const title = hevyTitle(payload.title)
  const exerciseType = oneOf(payload.exercise_type, HEVY_EXERCISE_TYPES, 'exercise_type')
  const equipment = oneOf(payload.equipment_category, HEVY_EQUIPMENT, 'equipment_category')
  const muscle = oneOf(payload.muscle_group, HEVY_MUSCLE_GROUPS, 'muscle_group')
  const others = payload.other_muscles == null ? [] : payload.other_muscles
  if (!Array.isArray(others)) throw new Error('payload.other_muscles must be a list')
  const otherMuscles = [...new Set(others.map((m) => oneOf(m, HEVY_MUSCLE_GROUPS, 'other_muscles')))].filter((m) => m !== muscle)

  let data: unknown
  try {
    data = await hevyRequest('POST', '/v1/exercise_templates', hevy, {
      exercise: { title, exercise_type: exerciseType, equipment_category: equipment, muscle_group: muscle, other_muscles: otherMuscles },
    })
  } catch (err) {
    // 403 "exceeds-custom-exercise-limit" (the spec's only documented 403 here).
    if (err instanceof HevyApiError && err.status === 403) {
      throw new Error("Hevy won't take another custom exercise on this account (its custom exercise limit).", { cause: err })
    }
    throw err
  }
  // The spec answers { id } (an integer in its example); a wrapped template is tolerated.
  const answer: Record<string, unknown> = isRecord(data) ? data : {}
  const wrapped: Record<string, unknown> = isRecord(answer.exercise_template) ? answer.exercise_template : {}
  const id = hevyTemplateId(answer.id ?? wrapped.id ?? answer.exercise_template_id)
  if (!id) return { template_id: null, stored: false }
  let template: HevyTemplateRow | null = null
  try {
    template = await fetchExerciseTemplateById(id, hevy)
  } catch (err) {
    console.warn(`hevy-api: new exercise ${id} not read back: ${(err as Error).message}`)
  }
  if (!template) return { template_id: id, stored: false }
  await upsertExerciseTemplatesToDb(supabase, userId, [template])
  return { template_id: id, stored: true }
}

// ---------------------------------------------------------------------------
// Create a routine folder — POST /v1/routine_folders, then GET it by id
// ---------------------------------------------------------------------------
// Hevy puts a new folder first ("created at index 0"). Its index is not
// stored: the app lists folders by title.

function cleanFolder(raw: unknown): { id: number; title: string } | null {
  if (!isRecord(raw)) return null
  const id = raw.id
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof raw.title !== 'string' || !raw.title.trim()) return null
  return { id, title: raw.title }
}

async function handleCreateRoutineFolder(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
  payload: Record<string, unknown>,
) {
  const title = hevyTitle(payload.title)
  const data = await hevyRequest('POST', '/v1/routine_folders', hevy, { routine_folder: { title } })
  const created = cleanFolder(unwrapEntity(data, 'routine_folder'))
  if (!created) return { folder_id: null, stored: false }
  let folder = created
  try {
    const back = await hevyRequest('GET', `/v1/routine_folders/${created.id}`, hevy)
    folder = cleanFolder(unwrapEntity(back, 'routine_folder')) ?? created
  } catch (err) {
    // The POST answer already is the folder; the read-back only confirms it.
    console.warn(`hevy-api: new folder ${created.id} not read back: ${(err as Error).message}`)
  }
  const { error } = await supabase.from('hevy_routine_folders').upsert(
    { id: folder.id, user_id: userId, title: folder.title, synced_at: new Date().toISOString() },
    { onConflict: 'id' },
  )
  if (error) throw error
  return { folder_id: folder.id, stored: true }
}

// ---------------------------------------------------------------------------
// Fetch missing workouts — every page of GET /v1/workouts (10 per page)
// ---------------------------------------------------------------------------
// For the Hevy card's count check (154): stores each workout Hevy lists that
// isn't here, then reads the count again. Nothing here is deleted: after a
// COMPLETE listing, the stored workouts Hevy no longer lists are returned
// (`not_in_hevy_workouts`) and the app offers to delete them, with Undo.

async function handleSyncMissingWorkouts(
  supabase: SupabaseClient,
  userId: string,
  hevy: HevyAccess,
) {
  const hevyIds = new Set<string>()
  const added: HevyWorkout[] = []
  let allNamed = true
  const listed = hevyListAll('/v1/workouts', 'workouts', 10, hevy, async (items) => {
    const workouts = items.filter((w): w is HevyWorkout => isRecord(w) && typeof w.id === 'string' && !!w.id)
    // A listed workout without its id could be any of the ones here: then none is said to be missing in Hevy.
    if (workouts.length < items.length) allNamed = false
    if (workouts.length === 0) return
    for (const w of workouts) hevyIds.add(w.id)
    const { data, error } = await supabase.from('hevy_workouts').select('id')
      .eq('user_id', userId).in('id', workouts.map((w) => w.id))
    if (error) throw error
    const have = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id))
    for (const w of workouts) {
      if (have.has(w.id)) continue
      await upsertWorkoutToDb(supabase, userId, w)
      added.push(w)
    }
  })
  // A list that stopped early still brought what it had: the answer says it is not complete.
  const whole = await listed.then((l) => l.complete, (err) => { if (err instanceof HevyListStopped) return false; throw err })
  await ensureTemplatesQuietly(supabase, userId, added, hevy)
  const account = await refreshHevyAccount(supabase, userId, hevy)

  // Only a complete listing can say what Hevy doesn't have.
  const complete = whole && allNamed
  type Stored = { id: string; title: string | null; start_time: string | null }
  let notInHevy: Stored[] | null = null
  if (complete) {
    notInHevy = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('hevy_workouts').select('id, title, start_time')
        .eq('user_id', userId).order('id').range(from, from + 999)
      if (error) throw error
      const rows = (data ?? []) as Stored[]
      notInHevy.push(...rows.filter((r) => !hevyIds.has(r.id)))
      if (rows.length < 1000) break
    }
  }
  return {
    added: added.length, complete,
    not_in_hevy: notInHevy ? notInHevy.length : null,
    not_in_hevy_workouts: notInHevy,
    hevy_workout_count: account.hevy_workout_count,
    account_error: account.error,
  }
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  const started = Date.now()
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers })
  }

  try {
    // --- Auth ---
    const authHeader = req.headers.get('authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization' }), {
        status: 401,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      serviceKey(),
    )

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''))
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    // --- Owner check ---
    // Writes go to ONE shared Hevy account (global HEVY_API_KEY): a valid JWT
    // alone would let any signed-up user create/overwrite the real owner's
    // workouts, routines and body measurements. Gate on the fixed owner id.
    const ownerId = Deno.env.get('HEVY_USER_ID')
    if (!ownerId || user.id !== ownerId) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
    }

    // --- Hevy API key ---
    const hevyApiKey = Deno.env.get('HEVY_API_KEY')
    if (!hevyApiKey) {
      return new Response(
        JSON.stringify({ error: 'HEVY_API_KEY not configured' }),
        { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } },
      )
    }

    // --- Parse body ---
    const body = await req.json().catch(() => null)
    const action: string | undefined = body?.action
    const payload: Record<string, unknown> | undefined = body?.payload

    if (!action || payload === undefined) {
      return new Response(
        JSON.stringify({ error: 'Missing action or payload' }),
        { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } },
      )
    }

    // --- Dispatch ---
    const hevy: HevyAccess = { key: hevyApiKey, until: started + RUN_MS }
    let result: unknown

    try {
      switch (action) {
        case 'create_workout':
          result = await handleCreateWorkout(supabase, user.id, hevy, payload)
          break
        case 'update_workout':
          result = await handleUpdateWorkout(supabase, user.id, hevy, payload)
          break
        case 'create_routine':
          result = await handleCreateRoutine(supabase, user.id, hevy, payload)
          break
        case 'update_routine':
          result = await handleUpdateRoutine(supabase, user.id, hevy, payload)
          break
        case 'send_targets':
          result = await handleSendTargets(supabase, user.id, hevy, payload)
          break
        case 'change_routine':
          result = await handleChangeRoutine(supabase, user.id, hevy, payload)
          break
        case 'send_short':
          result = await handleSendShort(supabase, user.id, hevy, payload)
          break
        case 'upsert_body_measurement':
          result = await handleUpsertBodyMeasurement(supabase, user.id, hevy, payload)
          break
        case 'exercise_history':
          result = await handleExerciseHistory(hevy, payload)
          break
        case 'create_exercise_template':
          result = await handleCreateExerciseTemplate(supabase, user.id, hevy, payload)
          break
        case 'create_routine_folder':
          result = await handleCreateRoutineFolder(supabase, user.id, hevy, payload)
          break
        case 'sync_missing_workouts':
          result = await handleSyncMissingWorkouts(supabase, user.id, hevy)
          break
        case 'workout_pictures':
          result = await handleWorkoutPictures(supabase, user.id, payload)
          break
        default:
          return new Response(
            JSON.stringify({ error: `Unknown action: ${action}` }),
            { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } },
          )
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : (err as { message?: string } | null)?.message ?? JSON.stringify(err)
      if (err instanceof HevyApiError || err instanceof ServiceError) {
        return new Response(
          JSON.stringify({ error: msg }),
          { status: 502, headers: { ...headers, 'Content-Type': 'application/json' } },
        )
      }
      // DB or validation errors
      return new Response(
        JSON.stringify({ error: msg }),
        { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } },
      )
    }

    // An answer that holds a picture's address is never kept by a cache on its way (security review, 22.12.2026).
    const noStore = action === 'workout_pictures' ? { 'Cache-Control': 'no-store' } : {}
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { ...headers, ...noStore, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('hevy-api error:', err)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...headers, 'Content-Type': 'application/json' },
    })
  }
})
