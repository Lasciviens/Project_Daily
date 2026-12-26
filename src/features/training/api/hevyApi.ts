import { supabase } from '../../../integrations/supabase/client'
import { EDGE_LIMIT_MS, fetchWithin } from '../../../shared/net/fetchWithin'
import { currentUserId, requireSession } from '../../../shared/utils/requireUser'
import { logError } from '../../../shared/utils/logError'
import { workoutWindowFilter, localDayBoundsIso, workoutLocalDay } from '../workoutDates'
import type { ProgressSetRow, ProgressTemplateRow } from '../progressAggregate'
import type {
  HevyWorkout,
  HevyWorkoutExercise,
  HevySet,
  HevyExerciseTemplate,
  HevyBodyMeasurement,
  HevyRoutine,
  HevyRoutineExercise,
  HevyRoutineSet,
  HevyRoutineFolder,
  HevySyncState,
  HevyAccount,
  HevyPinnedNote,
} from '../types.hevy'
import { workoutPictures, type WorkoutPicture } from '../hevyPictures'
import type { CustomExercisePayload } from '../hevyEnums'
import type { SentTargets, TargetExercise } from '../plan/hevyTargets'
import type { RoutineChange, RoutineChangeAnswer } from '../plan/reviewChange'
import type { KeptExercise, SentShort } from '../plan/shortSession'
import type { WorkoutTime } from '../plan/sessionRows'
import type { HevyHistorySet } from '../exerciseHistory'
import type { HevySyncParts, MissingWorkoutsResult } from '../hevyAccountModel'

// ─── Paged reads ─────────────────────────────────────────────────────────────
// PostgREST caps every response at 1,000 rows (no max_rows override in
// config.toml), so every read that can grow past that pages — and pages are
// ORDERED by a unique column, because Postgres doesn't keep LIMIT/OFFSET
// pages stable without one (rows could repeat or vanish between pages).
// Long id lists go through `.in()` in chunks: a few hundred uuids in one GET
// query string is 20+ KB.

const PAGE = 1000
const IN_CHUNK = 150

type PageResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>

/** Every page of an ordered query. `parallel` > 1 fetches that many pages
 *  per round trip (for the big all-time reads); the first short page ends it. */
async function fetchAllPages<T>(page: (from: number, to: number) => PageResult<T>, parallel = 1): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; ; offset += PAGE * parallel) {
    const batch = await Promise.all(Array.from({ length: parallel }, (_, i) => page(offset + i * PAGE, offset + (i + 1) * PAGE - 1)))
    for (const { data, error } of batch) {
      if (error) throw error
      const rows = data ?? []
      out.push(...rows)
      if (rows.length < PAGE) return out
    }
  }
}

function chunks<T>(xs: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}

/** Every row whose `ids` column matches, paged and chunked. */
async function fetchByIds<T>(ids: readonly string[], page: (part: string[], from: number, to: number) => PageResult<T>): Promise<T[]> {
  if (ids.length === 0) return []
  const parts = await Promise.all(chunks(ids).map(part => fetchAllPages<T>((f, t) => page(part, f, t))))
  return parts.flat()
}

// ─── Linked reads ────────────────────────────────────────────────────────────
// A parent with its children in ONE request (PostgREST follows the foreign keys of 024: a routine's exercises
// and their sets, a workout's exercises and their sets) instead of one request per level, each waiting for the
// one before (owner, 16.11.2026: "it takes around 1+ s to load from db" — Training's first read took six
// rounds). The answer is rebuilt in exactly the order the level-by-level read gave. That read stays as the
// fallback: if the linked one fails for any reason it runs instead, and when the API says it can't follow a
// link (PGRST200 / PGRST201) the linked read is left out for the rest of the session.

let linkedReadsOff = false

async function linkedOr<T>(what: string, linked: () => Promise<T>, levelByLevel: () => Promise<T>): Promise<T> {
  if (linkedReadsOff) return levelByLevel()
  try {
    return await linked()
  } catch (err) {
    const code = (err as { code?: string } | null)?.code
    if (code === 'PGRST200' || code === 'PGRST201') {
      linkedReadsOff = true
      logError(`hevy_linked_read_refused: ${what}`, { code, message: (err as { message?: string }).message })
    }
    return levelByLevel()
  }
}

/** uuid ids in the order Postgres gives them (their text, compared by character code). */
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const byIndexThenId = (a: { index: number; id: string }, b: { index: number; id: string }) => a.index - b.index || byId(a, b)

// ─── Workout dates ───────────────────────────────────────────────────────────
// Effective date = start_time, else hevy_created_at (workoutDates.ts).
export { workoutWindowFilter, localDayBoundsIso, workoutLocalDay }

// ─── Workouts ────────────────────────────────────────────────────────────────

/** A workout row plus, when asked for, what the list card shows. */
export interface HevyWorkoutListItem extends HevyWorkout {
  exercise_count?: number
  /** Up to three distinct primary muscles, in exercise order. */
  muscle_groups?:  string[]
}

type WorkoutRowWithExercises = HevyWorkout & { hevy_workout_exercises?: { exercise_template_id: string | null; index: number }[] }

export async function fetchHevyWorkouts(opts: {
  limit?: number
  offset?: number
  /** ISO instants on the workout's effective date. */
  from?: string
  to?: string
  /** Adds exercise_count + muscle_groups (the Workouts list cards). */
  includeExercises?: boolean
} = {}): Promise<HevyWorkoutListItem[]> {
  const { limit = 20, offset = 0, from, to, includeExercises = false } = opts

  let query = supabase
    .from('hevy_workouts')
    .select(includeExercises ? '*, hevy_workout_exercises(exercise_template_id, index)' : '*')
    .order('start_time', { ascending: false, nullsFirst: false })
    .order('hevy_created_at', { ascending: false })
    .order('id', { ascending: true })
  if (from || to) query = query.or(workoutWindowFilter(from, to))

  const { data, error } = await query.range(offset, offset + limit - 1)
  if (error) throw error
  const rows = (data ?? []) as unknown as WorkoutRowWithExercises[]
  if (!includeExercises) return rows

  const templateIds = [...new Set(rows.flatMap(w => (w.hevy_workout_exercises ?? []).map(e => e.exercise_template_id).filter((id): id is string => !!id)))]
  const templates = await fetchByIds<{ id: string; primary_muscle_group: string | null }>(templateIds, (part, f, t) =>
    supabase.from('hevy_exercise_templates').select('id, primary_muscle_group').in('id', part).order('id').range(f, t))
  const muscleById = new Map(templates.map(t => [t.id, t.primary_muscle_group]))

  return rows.map(({ hevy_workout_exercises: exercises = [], ...w }) => {
    const groups: string[] = []
    for (const ex of [...exercises].sort((a, b) => a.index - b.index)) {
      const mg = ex.exercise_template_id ? muscleById.get(ex.exercise_template_id) : null
      if (mg && !groups.includes(mg)) groups.push(mg)
      if (groups.length >= 3) break
    }
    return { ...w, exercise_count: exercises.length, muscle_groups: groups }
  })
}

/** Every workout performed on the LOCAL days [fromDate, toDate] — the
 *  calendar and week counts read this instead of "the latest N". */
export async function fetchHevyWorkoutsInRange(fromDate: string, toDate: string): Promise<HevyWorkout[]> {
  const { fromISO, toISO } = localDayBoundsIso(fromDate, toDate)
  return fetchAllPages<HevyWorkout>((f, t) =>
    supabase
      .from('hevy_workouts')
      .select('*')
      .or(workoutWindowFilter(fromISO, toISO))
      .order('start_time', { ascending: false, nullsFirst: false })
      .order('id', { ascending: true })
      .range(f, t))
}

export interface ExerciseVolumeRow {
  templateId:  string
  workoutId:   string
  workoutDate: string   // ISO — effective date (start_time ?? hevy_created_at)
  workingSets: number   // sets with type !== 'warmup'
  /** The Hevy routine the session was started from (null = freeform). */
  routineId:   string | null
}

type WorkoutDateRow = { id: string; start_time: string | null; hevy_created_at: string }
type ExerciseRow = { id: string; hevy_workout_id: string; exercise_template_id: string }

async function fetchWorkoutsInWindow<T extends WorkoutDateRow>(cols: string, fromISO: string, toISO: string): Promise<T[]> {
  return fetchAllPages<T>((f, t) =>
    supabase.from('hevy_workouts').select(cols).or(workoutWindowFilter(fromISO, toISO)).order('id').range(f, t) as unknown as PageResult<T>)
}

async function fetchExercisesForWorkouts(workoutIds: string[]): Promise<ExerciseRow[]> {
  return fetchByIds<ExerciseRow>(workoutIds, (part, f, t) =>
    supabase.from('hevy_workout_exercises').select('id, hevy_workout_id, exercise_template_id').in('hevy_workout_id', part).order('id').range(f, t))
}

interface WorkoutTree<W, S> { workouts: W[]; exRows: ExerciseRow[]; sets: S[] }

/** The window's workouts, their exercises and those exercises' sets, one level after the other (three rounds). */
async function fetchWorkoutTreeLevelByLevel<W extends WorkoutDateRow, S extends { id: string; hevy_exercise_id: string }>(
  cols: string, setCols: string, fromISO: string, toISO: string,
): Promise<WorkoutTree<W, S>> {
  const workouts = await fetchWorkoutsInWindow<W>(cols, fromISO, toISO)
  if (!workouts.length) return { workouts, exRows: [], sets: [] }
  const exRows = await fetchExercisesForWorkouts(workouts.map(w => w.id))
  if (!exRows.length) return { workouts, exRows, sets: [] }
  const sets = await fetchByIds<S>(exRows.map(e => e.id), (part, f, t) =>
    supabase.from('hevy_sets').select(setCols).in('hevy_exercise_id', part).order('id').range(f, t) as unknown as PageResult<S>)
  return { workouts, exRows, sets }
}

/** The same three lists from one linked request, in the order the level-by-level read gives them (its id chunks kept). */
async function fetchWorkoutTreeLinked<W extends WorkoutDateRow, S extends { id: string; hevy_exercise_id: string }>(
  cols: string, setCols: string, fromISO: string, toISO: string,
): Promise<WorkoutTree<W, S>> {
  type Linked = W & { hevy_workout_exercises?: (ExerciseRow & { hevy_sets?: S[] })[] | null }
  const rows = await fetchWorkoutsInWindow<Linked>(`${cols}, hevy_workout_exercises(id, hevy_workout_id, exercise_template_id, hevy_sets(${setCols}))`, fromISO, toISO)
  const setsByExercise = new Map<string, S[]>()
  const exRows: ExerciseRow[] = []
  for (const part of chunks(rows)) {
    const inPart: ExerciseRow[] = []
    for (const w of part) {
      for (const { hevy_sets = [], ...e } of w.hevy_workout_exercises ?? []) {
        inPart.push(e)
        setsByExercise.set(e.id, hevy_sets ?? [])
      }
    }
    exRows.push(...inPart.sort(byId))
  }
  const sets: S[] = []
  for (const part of chunks(exRows)) sets.push(...part.flatMap(e => setsByExercise.get(e.id) ?? []).sort(byId))
  const workouts = rows.map(row => {
    const w = { ...row }
    delete w.hevy_workout_exercises
    return w as unknown as W
  })
  return { workouts, exRows, sets }
}

function fetchWorkoutTree<W extends WorkoutDateRow, S extends { id: string; hevy_exercise_id: string }>(
  cols: string, setCols: string, fromISO: string, toISO: string,
): Promise<WorkoutTree<W, S>> {
  return linkedOr('workouts',
    () => fetchWorkoutTreeLinked<W, S>(cols, setCols, fromISO, toISO),
    () => fetchWorkoutTreeLevelByLevel<W, S>(cols, setCols, fromISO, toISO))
}

// Per-exercise WORKING-set counts over a date range, for the volume-based
// muscle map. Effective date = start_time (hevy_created_at fallback).
export async function fetchMuscleVolume(fromISO: string, toISO: string): Promise<ExerciseVolumeRow[]> {
  const { workouts, exRows, sets } = await fetchWorkoutTree<WorkoutDateRow & { routine_id: string | null }, { id: string; hevy_exercise_id: string; type: string | null }>(
    'id, start_time, hevy_created_at, routine_id', 'id, hevy_exercise_id, type', fromISO, toISO)
  if (!workouts.length) return []
  const dateByWorkout = new Map(workouts.map(w => [w.id, w.start_time ?? w.hevy_created_at]))
  const routineByWorkout = new Map(workouts.map(w => [w.id, w.routine_id ?? null]))
  if (!exRows.length) return []
  const workingByExercise = new Map<string, number>()
  for (const s of sets) {
    if (s.type === 'warmup') continue
    workingByExercise.set(s.hevy_exercise_id, (workingByExercise.get(s.hevy_exercise_id) ?? 0) + 1)
  }

  return exRows
    .map(e => ({
      templateId:  e.exercise_template_id,
      workoutId:   e.hevy_workout_id,
      workoutDate: dateByWorkout.get(e.hevy_workout_id) ?? '',
      workingSets: workingByExercise.get(e.id) ?? 0,
      routineId:   routineByWorkout.get(e.hevy_workout_id) ?? null,
    }))
    .filter(r => r.templateId)
}

// ─── Progress (exercise progression / weekly volume / consistency) ───────────
// One bulk fetch feeding all of progressAggregate.ts's pure functions.

// The aggregation functions only need `id`/`type`; the exercise-picker UI
// also needs a name and muscle group, and the weekly-sets-per-muscle trend
// credits secondary muscles from hevy_exercise_template_muscles.
export interface TrainingExerciseTemplate extends ProgressTemplateRow {
  title: string
  primary_muscle_group: string | null
  secondary_muscle_groups: string[]
}

export interface TrainingHistory {
  sets:      ProgressSetRow[]
  templates: TrainingExerciseTemplate[]
  /** The window's workouts with their times. Missing from an answer this device kept before 25.12.2026. */
  workouts?: WorkoutTime[]
}

type HistorySetRow = {
  id: string; hevy_exercise_id: string; exercise_template_id: string; index: number
  type: ProgressSetRow['set_type']
  weight_kg: number | null; reps: number | null
  duration_seconds: number | null; distance_meters: number | null
  rpe: number | null
}

export async function fetchTrainingHistory(fromISO: string, toISO: string): Promise<TrainingHistory> {
  type W = WorkoutDateRow & { title: string | null; routine_id: string | null; end_time: string | null; is_short?: boolean }
  const read = (cols: string) => fetchWorkoutTree<W, HistorySetRow>(
    cols, 'id, hevy_exercise_id, exercise_template_id, index, type, weight_kg, reps, duration_seconds, distance_meters, rpe', fromISO, toISO)
  const cols = 'id, title, start_time, end_time, hevy_created_at, routine_id'
  // Before migration 249 there is no is_short: no short session either. The second read can go once 249 has run everywhere.
  const { workouts, exRows, sets: rows } = await read(`${cols}, is_short`).catch((e: unknown) => {
    if (isMissingColumn(e as PgError)) return read(cols)
    throw e
  })
  if (!workouts.length) return { sets: [], templates: [] }

  // A session is filed under the LOCAL day it started (the same day the
  // calendar, Workouts and Daily show). The UTC date put a 00:30 Oslo session
  // on the previous day — and a Monday 00:30 one in the previous week.
  const workoutById = new Map(workouts.map(w => [w.id, w]))

  if (!exRows.length) return { sets: [], templates: [] }
  const workoutIdByExercise = new Map(exRows.map(e => [e.id, e.hevy_workout_id]))

  const sets: ProgressSetRow[] = []
  for (const s of rows) {
    const workoutId = workoutIdByExercise.get(s.hevy_exercise_id)
    const w = workoutId ? workoutById.get(workoutId) : undefined
    const date = w ? workoutLocalDay(w) : ''
    if (!workoutId || !w || !date) continue
    sets.push({
      workout_id: workoutId, date, exercise_template_id: s.exercise_template_id,
      set_type: s.type, weight_kg: s.weight_kg, reps: s.reps,
      duration_seconds: s.duration_seconds, distance_meters: s.distance_meters,
      routine_id: w.routine_id ?? null, rpe: s.rpe,
      set_index: s.index, workout_title: w.title ?? null, ...(w.is_short ? { is_short: true } : {}),
    })
  }

  const templateIds = [...new Set(sets.map(s => s.exercise_template_id))]
  const [templates, muscleRows] = await Promise.all([
    fetchByIds<{ id: string; title: string; type: string; primary_muscle_group: string | null }>(templateIds, (part, f, t) =>
      supabase.from('hevy_exercise_templates').select('id, title, type, primary_muscle_group').in('id', part).order('id').range(f, t)),
    fetchByIds<{ id: string; exercise_template_id: string; muscle_group: string }>(templateIds, (part, f, t) =>
      supabase.from('hevy_exercise_template_muscles').select('id, exercise_template_id, muscle_group').in('exercise_template_id', part).order('id').range(f, t)),
  ])
  const secondariesByTemplate = new Map<string, string[]>()
  for (const m of muscleRows) {
    const bucket = secondariesByTemplate.get(m.exercise_template_id) ?? []
    bucket.push(m.muscle_group)
    secondariesByTemplate.set(m.exercise_template_id, bucket)
  }

  return {
    sets,
    templates: templates.map(t => ({ ...t, secondary_muscle_groups: secondariesByTemplate.get(t.id) ?? [] })),
    workouts: workouts.map(w => ({ id: w.id, routine_id: w.routine_id ?? null, start_time: w.start_time ?? null, end_time: w.end_time ?? null, ...(w.is_short ? { is_short: true } : {}) })),
  }
}

// ─── Workout detail ──────────────────────────────────────────────────────────

export async function fetchHevyWorkoutDetail(id: string): Promise<HevyWorkout | null> {
  const { data: workout, error: workoutErr } = await supabase
    .from('hevy_workouts')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (workoutErr) throw workoutErr
  if (!workout) return null

  const { data: exercises, error: exErr } = await supabase
    .from('hevy_workout_exercises')
    .select('*')
    .eq('hevy_workout_id', id)
    .order('index')
  if (exErr) throw exErr

  const exerciseList: HevyWorkoutExercise[] = exercises ?? []
  if (exerciseList.length > 0) {
    const [sets, templates] = await Promise.all([
      fetchByIds<HevySet>(exerciseList.map(e => e.id), (part, f, t) =>
        supabase.from('hevy_sets').select('*').in('hevy_exercise_id', part).order('index').order('id').range(f, t)),
      // The template's type decides how each set is written (kg × reps,
      // seconds, metres, assistance).
      fetchByIds<HevyExerciseTemplate>([...new Set(exerciseList.map(e => e.exercise_template_id))], (part, f, t) =>
        supabase.from('hevy_exercise_templates').select('*').in('id', part).order('id').range(f, t)),
    ])
    const setsByExercise = new Map<string, HevySet[]>()
    for (const s of sets) {
      const bucket = setsByExercise.get(s.hevy_exercise_id) ?? []
      bucket.push(s)
      setsByExercise.set(s.hevy_exercise_id, bucket)
    }
    const templateById = new Map(templates.map(t => [t.id, t]))
    for (const ex of exerciseList) {
      ex.sets = setsByExercise.get(ex.id) ?? []
      ex.template = templateById.get(ex.exercise_template_id)
    }
  }

  return { ...workout, exercises: exerciseList }
}

// ─── Body Measurements ────────────────────────────────────────────────────────

export async function fetchBodyMeasurements(limit = 50): Promise<HevyBodyMeasurement[]> {
  const { data, error } = await supabase
    .from('hevy_body_measurements')
    .select('*')
    .order('date', { ascending: false })
    .limit(limit)
  if (error) throw error
  return data ?? []
}

/** What is stored for one date right now (null when nothing is) — the
 *  measurement form loads it fresh whenever its date changes. */
export async function fetchBodyMeasurementForDate(date: string): Promise<HevyBodyMeasurement | null> {
  const { data, error } = await supabase
    .from('hevy_body_measurements')
    .select('*')
    .eq('date', date)
    .maybeSingle()
  if (error) throw error
  return data ?? null
}

// ─── Edge Function Calls ──────────────────────────────────────────────────────

async function throwEdgeFunctionError(res: Response): Promise<never> {
  const text = await res.text()
  let message = text
  try {
    const json = JSON.parse(text)
    message = json.error ?? json.message ?? text
  } catch {
    // not JSON, use raw text
  }
  throw new Error(message)
}

async function postEdge(fn: string, body?: unknown): Promise<unknown> {
  const session = await requireSession()
  const res = await fetchWithin(EDGE_LIMIT_MS, 'Hevy', `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) await throwEdgeFunctionError(res)
  return res.json()
}

export interface InitialHevySyncResult extends HevySyncParts {
  exercise_templates: number
  routines: number
  workouts: number
  body_measurements: number
}

export async function triggerInitialHevySync(): Promise<InitialHevySyncResult> {
  return postEdge('hevy-initial-sync') as Promise<InitialHevySyncResult>
}

/** What Sync answers; the 154 fields say what it couldn't read
 *  (`exercise_templates`/`templates_added` null, `account_checked` false). */
export interface IncrementalHevySyncResult extends HevySyncParts {
  updated: number
  deleted: number
  routines?: number
}

/** `acceptNoNotes`: the owner said the pinned notes Hevy no longer lists should go here too. */
export async function triggerIncrementalHevySync({ acceptNoNotes = false } = {}): Promise<IncrementalHevySyncResult> {
  return postEdge('hevy-incremental-sync', acceptNoNotes ? { accept_no_notes: true } : undefined) as Promise<IncrementalHevySyncResult>
}

// ─── Hevy reads and writes through hevy-api (migration 154) ──────────────────

/** Hevy's own record of one exercise, set by set (read live, never stored). */
export async function fetchHevyExerciseHistory(templateId: string, startDate?: string): Promise<HevyHistorySet[]> {
  const res = await callHevyApi('exercise_history', { exercise_template_id: templateId, ...(startDate ? { start_date: startDate } : {}) }) as
    { exercise_history?: unknown }
  return Array.isArray(res?.exercise_history) ? res.exercise_history as HevyHistorySet[] : []
}

/** POST /v1/exercise_templates, then the new template is read back by id and
 *  stored here. `stored: false` = created in Hevy, arrives with the next Sync. */
export async function createHevyExerciseTemplate(payload: CustomExercisePayload): Promise<{ template_id: string | null; stored: boolean }> {
  return callHevyApi('create_exercise_template', payload) as Promise<{ template_id: string | null; stored: boolean }>
}

/** POST /v1/routine_folders, read back by id and stored here. */
export async function createHevyRoutineFolder(title: string): Promise<{ folder_id: number | null; stored: boolean }> {
  return callHevyApi('create_routine_folder', { title }) as Promise<{ folder_id: number | null; stored: boolean }>
}

/** Every page of Hevy's workout list: stores the ones missing here. */
export async function syncMissingHevyWorkouts(): Promise<MissingWorkoutsResult> {
  return callHevyApi('sync_missing_workouts', {}) as Promise<MissingWorkoutsResult>
}

// Writes go through hevy-api (Hevy stays the source of truth; the function
// upserts the local mirror from Hevy's own response).
export async function callHevyApi(action: string, payload: unknown): Promise<unknown> {
  return postEdge('hevy-api', { action, payload })
}

/** The next session's weights into its routine in Hevy: the server reads the routine there first and changes nothing else. */
export async function sendHevyTargets(input: { id: string; exercises: TargetExercise[] }): Promise<SentTargets> {
  return await callHevyApi('send_targets', input) as SentTargets
}

/** One change in one routine in Hevy (its rest, an exercise's place, one set more): read there first, the rest left as it is. */
export async function changeHevyRoutine(id: string, change: RoutineChange): Promise<RoutineChangeAnswer> {
  return await callHevyApi('change_routine', { id, change }) as RoutineChangeAnswer
}

/** A short version of a session as a routine of its own in Hevy (one, written over each time): the server makes it from the
 *  routine there (`id`), which stays as it is. */
export async function sendHevyShort(input: { id: string; exercises: KeptExercise[] }): Promise<SentShort> {
  return await callHevyApi('send_short', input) as SentShort
}

// ─── Routines ─────────────────────────────────────────────────────────────────
// Hevy's public API has no routine DELETE endpoint (checked against its
// published OpenAPI, 2026-09-27: /v1/routines has GET/POST, /{id} GET/PUT).
// A routine is deleted in the Hevy app and disappears here on the next Sync,
// which prunes local routines Hevy no longer returns.

/** Every routine of the owner's own. The one that holds a session's short version (249) is no routine to pick, plan or
 *  judge, so no screen gets it. */
export async function fetchHevyRoutines(): Promise<HevyRoutine[]> {
  const all = await linkedOr('routines', fetchHevyRoutinesLinked, fetchHevyRoutinesLevelByLevel)
  return all.filter(r => !r.is_short)
}

/** Every routine with its folder, exercises and their sets from one linked request (it took four rounds). */
async function fetchHevyRoutinesLinked(): Promise<HevyRoutine[]> {
  type LinkedExercise = HevyRoutineExercise & { hevy_routine_sets?: HevyRoutineSet[] | null }
  type Linked = HevyRoutine & { linked_folder?: { id: number; title: string } | null; hevy_routine_exercises?: LinkedExercise[] | null }
  const rows = await fetchAllPages<Linked>((f, t) =>
    supabase.from('hevy_routines')
      .select('*, linked_folder:hevy_routine_folders(id, title), hevy_routine_exercises(*, hevy_routine_sets(*))')
      .order('hevy_updated_at', { ascending: false }).order('id').range(f, t) as unknown as PageResult<Linked>)
  return rows.map(({ linked_folder, hevy_routine_exercises, ...r }) => ({
    ...(r as HevyRoutine),
    exercises: [...(hevy_routine_exercises ?? [])].sort(byIndexThenId).map(({ hevy_routine_sets, ...ex }) => ({
      ...(ex as HevyRoutineExercise),
      sets: [...(hevy_routine_sets ?? [])].sort(byIndexThenId),
    })),
    folder: r.folder_id != null && linked_folder ? (linked_folder as HevyRoutine['folder']) : undefined,
  }))
}

async function fetchHevyRoutinesLevelByLevel(): Promise<HevyRoutine[]> {
  const routines = await fetchAllPages<HevyRoutine>((f, t) =>
    supabase.from('hevy_routines').select('*').order('hevy_updated_at', { ascending: false }).order('id').range(f, t))
  if (!routines.length) return []

  const exerciseList = await fetchByIds<HevyRoutineExercise>(routines.map(r => r.id), (part, f, t) =>
    supabase.from('hevy_routine_exercises').select('*').in('hevy_routine_id', part).order('index').order('id').range(f, t))

  const sets = await fetchByIds<HevyRoutineSet>(exerciseList.map(e => e.id), (part, f, t) =>
    supabase.from('hevy_routine_sets').select('*').in('hevy_routine_exercise_id', part).order('index').order('id').range(f, t))
  const setMap = new Map<string, HevyRoutineSet[]>()
  for (const s of sets) {
    const bucket = setMap.get(s.hevy_routine_exercise_id) ?? []
    bucket.push(s)
    setMap.set(s.hevy_routine_exercise_id, bucket)
  }

  const exercisesByRoutine = new Map<string, HevyRoutineExercise[]>()
  for (const ex of [...exerciseList].sort((a, b) => a.index - b.index)) {
    ex.sets = (setMap.get(ex.id) ?? []).sort((a, b) => a.index - b.index)
    const bucket = exercisesByRoutine.get(ex.hevy_routine_id) ?? []
    bucket.push(ex)
    exercisesByRoutine.set(ex.hevy_routine_id, bucket)
  }

  const folderIds = [...new Set(routines.map(r => r.folder_id).filter((id): id is number => id != null))]
  const folderMap = new Map<number, HevyRoutine['folder']>()
  if (folderIds.length > 0) {
    const { data: folders, error: fErr } = await supabase
      .from('hevy_routine_folders')
      .select('id, title')
      .in('id', folderIds)
    if (fErr) throw fErr
    for (const f of (folders ?? []) as { id: number; title: string }[]) {
      folderMap.set(f.id, f as HevyRoutine['folder'])
    }
  }

  return routines.map(r => ({
    ...r,
    exercises: exercisesByRoutine.get(r.id) ?? [],
    folder: r.folder_id != null ? folderMap.get(r.folder_id) : undefined,
  }))
}

// ─── Exercise Templates ───────────────────────────────────────────────────────
// hevy-initial-sync imports Hevy's whole library, so both reads page: past
// 1,000 rows the end of the alphabet used to vanish from Exercises, the log
// form and routine search.

export async function fetchHevyExerciseTemplates(): Promise<HevyExerciseTemplate[]> {
  const [templates, muscles] = await Promise.all([
    fetchAllPages<HevyExerciseTemplate>((f, t) =>
      supabase.from('hevy_exercise_templates').select('*').order('title').order('id').range(f, t)),
    fetchAllPages<{ id: string; exercise_template_id: string; muscle_group: string }>((f, t) =>
      supabase.from('hevy_exercise_template_muscles').select('id, exercise_template_id, muscle_group').order('id').range(f, t)),
  ])
  if (!templates.length) return []

  const musclesByTemplate = new Map<string, string[]>()
  for (const m of muscles) {
    const bucket = musclesByTemplate.get(m.exercise_template_id) ?? []
    bucket.push(m.muscle_group)
    musclesByTemplate.set(m.exercise_template_id, bucket)
  }

  return templates.map(t => ({
    ...t,
    secondary_muscle_groups: musclesByTemplate.get(t.id) ?? [],
  }))
}

// A table or column a migration adds, read before that migration ran.
type PgError = { code?: string; message?: string } | null | undefined
const isMissingTable = (e: PgError) => e?.code === '42P01' || e?.code === 'PGRST205' || /Could not find the table/i.test(e?.message ?? '')
const isMissingColumn = (e: PgError) => e?.code === '42703' || e?.code === 'PGRST204'

/** One template with its secondary muscles (the exercise popup); null when
 *  the library here doesn't have it. */
export async function fetchHevyExerciseTemplate(id: string): Promise<HevyExerciseTemplate | null> {
  const [{ data, error }, { data: muscles, error: mErr }] = await Promise.all([
    supabase.from('hevy_exercise_templates').select('*').eq('id', id).maybeSingle(),
    supabase.from('hevy_exercise_template_muscles').select('muscle_group').eq('exercise_template_id', id).order('muscle_group'),
  ])
  if (error) throw error
  if (mErr) throw mErr
  if (!data) return null
  return { ...(data as HevyExerciseTemplate), secondary_muscle_groups: (muscles ?? []).map(m => m.muscle_group as string) }
}

/** template id → Hevy's picture, for every exercise that has one. Before
 *  migration 154 there is no column: no pictures (the GIFs still show).
 *  The fallback can go once 154 has run everywhere. */
export async function fetchHevyExerciseThumbnails(): Promise<Record<string, string>> {
  try {
    const rows = await fetchAllPages<{ id: string; thumbnail_url: string | null }>((f, t) =>
      supabase.from('hevy_exercise_templates').select('id, thumbnail_url').not('thumbnail_url', 'is', null).order('id').range(f, t))
    return Object.fromEntries(rows.filter(r => r.thumbnail_url).map(r => [r.id, r.thumbnail_url as string]))
  } catch (e) {
    if (isMissingColumn(e as PgError)) return {}
    throw e
  }
}

// ─── Pinned notes and workout pictures (migration 243) ───────────────────────

/** The notes pinned to one exercise in Hevy, oldest first (the order Hevy lists them in). Read-only here. Before
 *  migration 243 there is no table: no notes. The guard can go once 243 has run everywhere. */
export async function fetchHevyPinnedNotes(templateId: string): Promise<HevyPinnedNote[]> {
  const { data, error } = await supabase
    .from('hevy_pinned_notes')
    .select('id, exercise_template_id, content, hevy_created_at')
    .eq('exercise_template_id', templateId)
    .order('hevy_created_at', { ascending: true, nullsFirst: false })
    .order('id')
  if (error) {
    if (isMissingTable(error)) return []
    throw error
  }
  return (data ?? []) as HevyPinnedNote[]
}

/** One workout's picture addresses, in Hevy's order. They come through hevy-api with the owner's token: the table
 *  that holds them is closed to the browser (and so to the assistant's read query). Every entry is checked again
 *  here (`workoutPictures`): only pictures on Hevy's own picture host come back. */
export async function fetchHevyWorkoutPictures(workoutId: string): Promise<WorkoutPicture[]> {
  const res = await callHevyApi('workout_pictures', { workout_id: workoutId }) as { pictures?: unknown } | null
  return workoutPictures(res?.pictures)
}

export interface HevyAccountStatus {
  /** null before the first sync after migration 154 (or before 154 ran). */
  account: HevyAccount | null
  /** Workouts stored here that Hevy created up to its count check — what
   *  hevy_workout_count is compared with. null when there is no count yet. */
  localCount: number | null
}

export async function fetchHevyAccountStatus(): Promise<HevyAccountStatus> {
  const userId = await currentUserId()
  if (!userId) return { account: null, localCount: null }
  const { data, error } = await supabase.from('hevy_account').select('*').eq('user_id', userId).maybeSingle()
  if (error) {
    // Migration 154 not applied yet: the card shows what it showed before.
    if (isMissingTable(error)) return { account: null, localCount: null }
    throw error
  }
  const account = (data ?? null) as HevyAccount | null
  if (!account?.count_checked_at || account.hevy_workout_count == null) return { account, localCount: null }
  const { count, error: cErr } = await supabase
    .from('hevy_workouts')
    .select('id', { count: 'exact', head: true })
    .lte('hevy_created_at', account.count_checked_at)
  if (cErr) throw cErr
  return { account, localCount: count ?? 0 }
}

// ─── Routine Folders ──────────────────────────────────────────────────────────

export async function fetchHevyRoutineFolders(): Promise<HevyRoutineFolder[]> {
  const { data, error } = await supabase
    .from('hevy_routine_folders')
    .select('*')
    .order('title')
  if (error) throw error
  return data ?? []
}

// ─── Sync State ───────────────────────────────────────────────────────────────

export async function fetchHevySyncState(): Promise<HevySyncState | null> {
  const userId = await currentUserId()
  if (!userId) return null
  const { data, error } = await supabase
    .from('hevy_workout_events_cursor')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return data ?? null
}
