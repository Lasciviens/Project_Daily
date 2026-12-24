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

const hevyApiKey = Deno.env.get('HEVY_API_KEY')

// No call to Hevy lasts past this (the platform stops a run at 150 s); what comes after it is the database's.
const RUN_MS = 120_000

// Routines, routine folders, body measurements and the exercise library have
// NO event feed on Hevy, so the workout-events delta above never picks up a
// routine or a custom exercise you created in the Hevy app. These are small
// collections — on each Sync we re-fetch them all and upsert, so "Sync" keeps
// everything current without a full re-import. Folders and the library page
// through the shared block's helpers (syncAllRoutineFolders reads every page;
// it used to read only the first, at most 10 folders).
/** A routine kept here although Hevy listed none at all: the app asks before it goes. */
interface KeptRoutine { id: string; title: string | null }

async function refreshRoutines(supabase: SupabaseClient, userId: string, hevy: HevyAccess): Promise<{ total: number; kept: KeptRoutine[] }> {
  const seenIds = new Set<string>()
  // Pruning below deletes every local routine Hevy didn't return, so it may
  // only run after a COMPLETE listing: every page up to the last one, in the
  // documented shape. An answer without its `routines` list, or a page missing
  // in the middle, fails the Sync (hevyListAll); nothing at all without a page
  // count keeps the local rows.
  const { complete, total } = await hevyListAll('/v1/routines', 'routines', 10, hevy, async (items) => {
    const now = new Date().toISOString()
    for (const routine of items as HevyRoutine[]) {
      seenIds.add(routine.id)
      const { error: rErr } = await supabase.from('hevy_routines').upsert({
        id: routine.id, user_id: userId, folder_id: routine.folder_id ?? null,
        title: routine.title, notes: routine.notes ?? null,
        hevy_updated_at: routine.updated_at, hevy_created_at: routine.created_at, synced_at: now,
      }, { onConflict: 'id' })
      if (rErr) throw rErr

      const { error: delErr } = await supabase.from('hevy_routine_exercises')
        .delete().eq('hevy_routine_id', routine.id).eq('user_id', userId)
      if (delErr) throw delErr

      for (const ex of routine.exercises ?? []) {
        const { data: exRow, error: exErr } = await supabase.from('hevy_routine_exercises').insert({
          user_id: userId, hevy_routine_id: routine.id,
          exercise_template_id: ex.exercise_template_id, index: ex.index, title: ex.title,
          notes: ex.notes ?? null, rest_seconds: ex.rest_seconds ?? null, supersets_id: ex.superset_id ?? ex.supersets_id ?? null,
        }).select('id').single()
        if (exErr) throw exErr
        if ((ex.sets ?? []).length > 0) {
          const { error: sErr } = await supabase.from('hevy_routine_sets').insert(ex.sets.map((s) => ({
            user_id: userId, hevy_routine_exercise_id: exRow.id, index: s.index, type: s.type,
            weight_kg: s.weight_kg, reps: s.reps,
            rep_range_start: s.rep_range?.start ?? null, rep_range_end: s.rep_range?.end ?? null,
            distance_meters: s.distance_meters, duration_seconds: s.duration_seconds,
            rpe: s.rpe, custom_metric: s.custom_metric,
          })))
          if (sErr) throw sErr
        }
      }
    }
  })

  // Routines have no delete-event feed (see the comment above this function),
  // so a routine removed in the Hevy app between syncs previously left a
  // STALE local row forever — this function only ever upserted. Real bug this
  // fixes: the AI (or the UI) would db_query a stale id from hevy_routines and
  // then get a 404 "Routine not found" from Hevy on update/delete. Reconcile
  // against this fresh full list: anything local that Hevy didn't return this
  // time is gone from Hevy, so delete it here too. Cascades to
  // hevy_routine_exercises/hevy_routine_sets via their ON DELETE CASCADE FKs
  // (024_hevy.sql). A failed, cut or unreadable answer throws, so this is
  // reached only after a complete listing; and a listing with no routine at
  // all while several are here is read as an outage, not as "all deleted"
  // (24.12.2026): the plans and links that hang on them stay, and the answer
  // names them (`kept`) so the app can ask the owner.
  // Hevy's public API has no routine DELETE, so this is also how a routine
  // deleted in the Hevy app leaves the web app: the Routines tab says so.
  if (!complete) return { total, kept: [] }
  const { data, error: localErr } = await supabase
    .from('hevy_routines').select('id, title').eq('user_id', userId)
  if (localErr) throw localErr
  const local = (data ?? []) as KeptRoutine[]
  if (seenIds.size === 0 && local.length >= HEVY_EMPTY_HERE) return { total, kept: local.map(({ id, title }) => ({ id, title })) }
  const staleIds = local.map((r) => r.id).filter((id) => !seenIds.has(id))
  if (staleIds.length > 0) {
    const { error: staleErr } = await supabase.from('hevy_routines')
      .delete().eq('user_id', userId).in('id', staleIds)
    if (staleErr) throw staleErr
  }
  return { total, kept: [] }
}

async function refreshBodyMeasurements(supabase: SupabaseClient, userId: string, hevy: HevyAccess): Promise<void> {
  await hevyListAll('/v1/body_measurements', 'body_measurements', 10, hevy, async (items) => {
    const measurements = items as Record<string, unknown>[]
    const now = new Date().toISOString()
    // Map explicit columns — do NOT spread ...m: Hevy's measurement object
    // carries its own numeric `id`, which would land in the uuid `id` column
    // ("invalid input syntax for type uuid").
    const { error } = await supabase.from('hevy_body_measurements').upsert(
      measurements.map((m) => ({
        user_id: userId, date: m.date,
        weight_kg: m.weight_kg ?? null, lean_mass_kg: m.lean_mass_kg ?? null, fat_percent: m.fat_percent ?? null,
        neck_cm: m.neck_cm ?? null, shoulder_cm: m.shoulder_cm ?? null, chest_cm: m.chest_cm ?? null,
        left_bicep_cm: m.left_bicep_cm ?? null, right_bicep_cm: m.right_bicep_cm ?? null,
        left_forearm_cm: m.left_forearm_cm ?? null, right_forearm_cm: m.right_forearm_cm ?? null,
        // Hevy's OpenAPI names these seven without "_cm" (BodyMeasurement:
        // abdomen, waist, hips, left_thigh …); either name is read.
        abdomen_cm: m.abdomen ?? m.abdomen_cm ?? null, waist_cm: m.waist ?? m.waist_cm ?? null, hips_cm: m.hips ?? m.hips_cm ?? null,
        left_thigh_cm: m.left_thigh ?? m.left_thigh_cm ?? null, right_thigh_cm: m.right_thigh ?? m.right_thigh_cm ?? null,
        left_calf_cm: m.left_calf ?? m.left_calf_cm ?? null, right_calf_cm: m.right_calf ?? m.right_calf_cm ?? null,
        updated_at: now,
      })),
      { onConflict: 'user_id,date' },
    )
    if (error) throw error
  })
}

Deno.serve(async (req) => {
  const started = Date.now()
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers })
  }

  try {
    // Guard: HEVY_API_KEY must be set
    if (!hevyApiKey) {
      return new Response(
        JSON.stringify({ error: 'HEVY_API_KEY not configured' }),
        { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    // Verify JWT
    const authHeader = req.headers.get('authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization' }),
        { status: 401, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      serviceKey()
    )

    const { data: { user }, error: authError } = await supabase.auth.getUser(
      authHeader.replace('Bearer ', '')
    )
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid token' }),
        { status: 401, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    // Owner check: one shared Hevy account (global HEVY_API_KEY), so a valid
    // JWT alone isn't enough — gate on the fixed owner id (see hevy-sync).
    const ownerId = Deno.env.get('HEVY_USER_ID')
    if (!ownerId || user.id !== ownerId) {
      return new Response(
        JSON.stringify({ error: 'Forbidden' }),
        { status: 403, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    const hevy: HevyAccess = { key: hevyApiKey, until: started + RUN_MS }
    const posted: unknown = await req.json().catch(() => null) // a plain Sync sends no body
    const ownBody: Record<string, unknown> = isRecord(posted) ? posted : {}

    // Step 1: Read last cursor
    const { data: cursorRow, error: cursorReadError } = await supabase
      .from('hevy_workout_events_cursor')
      .select('last_events_since')
      .eq('user_id', user.id)
      .maybeSingle()

    if (cursorReadError) throw cursorReadError
    const since = cursorRow?.last_events_since ?? '1970-01-01T00:00:00Z'
    // The next cursor is the moment BEFORE the events are read: an edit made
    // in Hevy while this sync runs is read again next time (the upserts are
    // idempotent) instead of falling between the read and a later "now".
    const syncStartedAt = new Date().toISOString()

    // Step 2: Paginate all events since the cursor.
    // Hevy event shapes (oneOf):
    //   updated → { type: 'updated', workout: { ...full workout... } }
    //   deleted → { type: 'deleted', id: string, deleted_at: string }
    // NOTE: 'updated' events embed the full workout — there is no event.id on them.
    type HevyEvent =
      | { type: 'updated'; workout: HevyWorkout }
      | { type: 'deleted'; id: string; deleted_at: string }

    const allEvents: HevyEvent[] = []
    // Every page or nothing: an answer without its list of events, or a page missing in the middle, is an error, so the
    // cursor never moves past edits and deletions nobody read.
    try {
      await hevyListAll(`/v1/workouts/events?since=${encodeURIComponent(since)}`, 'events', 10, hevy, async (items) => {
        allEvents.push(...items as HevyEvent[])
      })
    } catch (err) {
      return new Response(
        JSON.stringify({ error: (err as Error).message }),
        { status: 502, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    // Separate events. Deletes carry an id; updates carry the full workout.
    // Dedupe updates by workout id, keeping the NEWEST version: Hevy lists
    // events "from newest to oldest" (its OpenAPI), so the first one seen
    // wins unless a later one carries a newer updated_at. (Overwriting on
    // every event used to keep the OLDEST edit of a workout edited twice
    // between syncs.)
    const toDeleteSet = new Set<string>()
    const toUpdate = new Map<string, HevyWorkout>()
    const time = (w: HevyWorkout) => { const t = Date.parse(w?.updated_at ?? ''); return Number.isNaN(t) ? -Infinity : t }

    for (const event of allEvents) {
      if (event?.type === 'deleted') {
        if (event.id) toDeleteSet.add(event.id)
      } else if (event?.type === 'updated' && event.workout?.id) {
        const seen = toUpdate.get(event.workout.id)
        if (!seen || time(event.workout) > time(seen)) toUpdate.set(event.workout.id, event.workout)
      }
    }

    // Step 3: Process deletions
    for (const workoutId of toDeleteSet) {
      const { error: deleteError } = await supabase
        .from('hevy_workouts')
        .delete()
        .eq('id', workoutId)
        .eq('user_id', user.id)
      // CASCADE handles hevy_workout_exercises and hevy_sets

      if (deleteError) {
        return new Response(
          JSON.stringify({ error: `delete hevy_workouts: ${deleteError.message}` }),
          { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } }
        )
      }
    }

    // Step 4: Process updates (skip workouts that were also deleted).
    // The workout payload is already embedded in the event — no re-fetch needed.
    let updatedCount = 0
    // Workout picture addresses left out because they are not on Hevy's own picture host (243): the toast says how many.
    let picturesRefused = 0

    for (const [workoutId, workout] of toUpdate) {
      if (toDeleteSet.has(workoutId)) continue

      try {
        picturesRefused += (await upsertWorkoutToDb(supabase, user.id, workout)).pictures_refused
      } catch (err) {
        return new Response(
          JSON.stringify({ error: `upsert workout: ${(err as Error).message}` }),
          { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } }
        )
      }

      updatedCount++
    }

    // Step 4b: Re-fetch the small, event-less collections so routines/folders/
    // body measurements and exercises (new custom ones, Hevy's pictures)
    // created or edited in the Hevy app show up on Sync (no more needing
    // "Import all" for a new routine).
    let routinesSynced = 0
    let routinesKept: KeptRoutine[] = []
    try {
      await syncAllRoutineFolders(supabase, user.id, hevy)
      ;({ total: routinesSynced, kept: routinesKept } = await refreshRoutines(supabase, user.id, hevy))
      await refreshBodyMeasurements(supabase, user.id, hevy)
    } catch (err) {
      return new Response(
        JSON.stringify({ error: `The workouts are in, but routines and body measurements are not: ${(err as Error).message}` }),
        { status: 502, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    // Step 4b-2: The notes pinned to exercises (243), on their own: they never fail the Sync. `pinned_notes: null` =
    // not read, or the list stopped early (then nothing was pruned). `pinned_notes_kept`: Hevy listed none at all while
    // that many are here; they go only when the owner says so (`accept_no_notes` in the body, the app's question).
    let pinnedNotes: number | null = null
    let notesKept = 0
    try {
      const notes = await syncAllPinnedNotes(supabase, user.id, hevy, ownBody.accept_no_notes === true)
      pinnedNotes = notes.complete ? notes.stored : null
      notesKept = notes.kept
    } catch (err) {
      console.warn(`hevy-incremental-sync: pinned notes not read: ${(err as Error).message}`)
    }

    // Step 4c: The exercise library (new custom exercises, Hevy's pictures),
    // on its own: it never fails the Sync — `exercise_templates: null` tells
    // the app it wasn't read this time (the next Sync tries again).
    let templatesSynced: number | null = null
    try {
      templatesSynced = await syncAllExerciseTemplates(supabase, user.id, hevy)
    } catch (err) {
      console.warn(`hevy-incremental-sync: exercise library not read: ${(err as Error).message}`)
    }

    // Step 4d: An updated workout naming an exercise the library doesn't
    // have gets it by id (the workouts are stored already, so a failure here
    // doesn't fail the Sync; `templates_added: null` says it wasn't checked).
    let templatesAdded: number | null = null
    try {
      const updated = [...toUpdate].filter(([id]) => !toDeleteSet.has(id)).map(([, w]) => w)
      templatesAdded = await ensureExerciseTemplates(supabase, user.id, updated, hevy)
    } catch (err) {
      console.warn(`hevy-incremental-sync: exercise templates not checked: ${(err as Error).message}`)
    }

    // Step 5: Advance the cursor to when this sync started reading
    const { error: cursorError } = await supabase
      .from('hevy_workout_events_cursor')
      .upsert(
        {
          user_id: user.id,
          last_events_since: syncStartedAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      )

    if (cursorError) {
      return new Response(
        JSON.stringify({ error: `upsert hevy_workout_events_cursor: ${cursorError.message}` }),
        { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } }
      )
    }

    // Step 6: The account — user info and Hevy's workout count, compared on
    // the Hevy card with the workouts stored here (154). Never fails the Sync.
    const account = await refreshHevyAccount(supabase, user.id, hevy)

    return new Response(
      JSON.stringify({
        updated: updatedCount, deleted: toDeleteSet.size, routines: routinesSynced,
        exercise_templates: templatesSynced, templates_added: templatesAdded,
        routines_kept: routinesKept, pinned_notes: pinnedNotes, pinned_notes_kept: notesKept, pictures_refused: picturesRefused,
        account_checked: account.ok, account_error: account.error, hevy_workout_count: account.hevy_workout_count,
      }),
      { status: 200, headers: { ...headers, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    const origin2 = req.headers.get('origin')
    const headers2 = corsHeaders(origin2)
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : (err as { message?: string } | null)?.message ?? JSON.stringify(err) }),
      { status: 500, headers: { ...headers2, 'Content-Type': 'application/json' } }
    )
  }
})
