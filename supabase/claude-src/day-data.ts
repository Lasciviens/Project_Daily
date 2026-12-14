// ─────────────────────────────────────────────────────────────────────────────
//  The `claude` function · reading one day (the day story, phase 3)
//
//  The database reads behind day-facts.ts, with the service-role client: it has no row level security, so every read of
//  a table that holds the owner's rows names the user id in the query itself (the id main.ts verified or took from its
//  own environment, never one from a request), as week-data.ts does. Reads are paged where a day can hold many rows. A
//  section whose read fails is named in `unreadable`, never passed off as empty; a table that is not there yet (an older
//  database) reads as empty.
// ─────────────────────────────────────────────────────────────────────────────

import type { Db } from './ledger.ts'
import { numOrNull, osloDay, osloMidnight, shiftDay } from './week-facts.ts'
import { allRows, MISSING_TABLE, optionalRows, PAGE, readTraining, unique, type DataRow, type QueryAnswer } from './week-data.ts'
import { dayFacts, dayRange, STORY_LIMITS, type DayFacts, type DayRows } from './day-facts.ts'
import { COMPARE } from '../../src/features/diary/dayCompare.ts'
import { splitAppleBodyRows, type BodyweightReading } from '../../src/features/health/bodyweight.ts'

const MISSING_COLUMN = new Set(['42703', 'PGRST204'])
const MISSING_FUNCTION = new Set(['42883', 'PGRST202'])

/** One row of an optional table: null when it is missing or has no row, an error when the read failed. */
async function optionalRow(read: () => PromiseLike<QueryAnswer>): Promise<DataRow | null> {
  const { data, error } = await read()
  if (error) {
    if (MISSING_TABLE.has(error.code ?? '')) return null
    throw new Error(`read failed ${error.code ?? ''}`.trim())
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as DataRow) : null
}

/** Whether the phone has posted a health row since the day ended: the story waits for it until 09:00 (storyWindow). */
export async function daySynced(db: Db, userId: string, day: string): Promise<boolean> {
  try {
    // The phone's own day metrics only (review, 14.12.2026): the index serves it, never a scan of every health row.
    const { data, error } = await db.from('health_metrics').select('recorded_at').eq('user_id', userId).in('metric_name', ['step_count', 'active_energy'])
      .gte('recorded_at', osloMidnight(shiftDay(day, 1)).toISOString()).limit(1)
    return !error && Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

async function readBodyweight(db: Db, userId: string, day: string): Promise<DayRows['bodyweight']> {
  const from = shiftDay(day, -30)
  const kg = (v: unknown) => numOrNull(v)
  const hevy = await optionalRows(() => db.from('hevy_body_measurements').select('date, weight_kg, fat_percent, lean_mass_kg, updated_at')
    .eq('user_id', userId).gte('date', from).lte('date', day).order('date').limit(PAGE))
  const report = await optionalRows(() => db.from('body_composition_reports').select('measured_at, weight_kg, body_fat_percent, lean_body_mass_kg')
    .eq('user_id', userId).gte('measured_at', osloMidnight(from).toISOString()).lt('measured_at', osloMidnight(shiftDay(day, 1)).toISOString()).order('measured_at').limit(PAGE))
  const apple = await allRows((a, b) => db.from('health_metrics').select('metric_name, date, recorded_at, source, value')
    .eq('user_id', userId).in('metric_name', ['weight_body_mass', 'body_fat_percentage', 'lean_body_mass']).gte('date', from).lte('date', day)
    .order('recorded_at', { ascending: true }).order('id', { ascending: true }).range(a, b))
  // The Diary's own readers' shapes (health/api/bodyweightApi.ts): a day, an instant, and the values.
  const hevyReadings: BodyweightReading[] = hevy.map(r => ({ date: String(r.date), at: typeof r.updated_at === 'string' ? r.updated_at : `${String(r.date)}T12:00:00Z`, kg: kg(r.weight_kg), fatPct: kg(r.fat_percent), leanKg: kg(r.lean_mass_kg) }))
  const reportReadings: BodyweightReading[] = report.flatMap(r => {
    const ms = Date.parse(String(r.measured_at))
    return Number.isFinite(ms) ? [{ date: osloDay(new Date(ms)), at: String(r.measured_at), kg: kg(r.weight_kg), fatPct: kg(r.body_fat_percent), leanKg: kg(r.lean_body_mass_kg) }] : []
  })
  const split = splitAppleBodyRows(apple.rows.map(r => {
    const qty = (r.value as DataRow | null)?.qty
    return { metric: String(r.metric_name), date: String(r.date), at: String(r.recorded_at), source: typeof r.source === 'string' ? r.source : null, qty: typeof qty === 'number' ? qty : null }
  }))
  return { scale: split.scale, report: reportReadings, hevy: [...hevyReadings, ...split.hevy] }
}

async function readWatchWorkouts(db: Db, userId: string, day: string): Promise<DataRow[]> {
  const cols = 'id, name, start_time, end_time, duration_seconds, active_energy_kj, active_energy_raw:raw->activeEnergyBurned, hevy_workout_id, source_app:raw->source->>identifier'
  const range = dayRange(day)
  const read = (c: string) => db.from('health_workouts').select(c).eq('user_id', userId).gte('start_time', range.startAt).lt('start_time', range.endAt).order('start_time').limit(PAGE)
  let answer: QueryAnswer = await read(cols)
  // Before 211 (no hevy_workout_id): the strength-name rule stands alone, as the Health page's reader falls back.
  if (answer.error && MISSING_COLUMN.has(answer.error.code ?? '')) answer = await read(cols.replace(', hevy_workout_id', ''))
  if (answer.error) {
    if (MISSING_TABLE.has(answer.error.code ?? '')) return []
    throw new Error(`read failed ${answer.error.code ?? ''}`.trim())
  }
  return Array.isArray(answer.data) ? (answer.data as DataRow[]) : []
}

async function readDayFood(db: Db, userId: string, day: string): Promise<{ food: DataRow[]; water: DataRow[]; targets: DataRow | null }> {
  const from = shiftDay(day, -7)
  const read = (cols: string) => allRows((a, b) => db.from('food_log_entries').select(cols)
    .eq('user_id', userId).eq('status', 'eaten').gte('date', from).lte('date', day).order('date').range(a, b))
  let food: DataRow[]
  try {
    food = (await read('date, meal_slot, custom_title, calories, protein_g, meal_group_title, supplement_schedule_id, eaten_time, recipe:recipes(title, user_id), ingredient:recipe_ingredient_library(name, user_id)')).rows
  } catch {
    // Before 158 / 160 / 181 (no dish name, dose or time): the lines without them.
    food = (await read('date, meal_slot, custom_title, calories, protein_g, recipe:recipes(title, user_id), ingredient:recipe_ingredient_library(name, user_id)')).rows
  }
  const water = await optionalRows(() => db.from('water_log_entries').select('date, amount_ml').eq('user_id', userId).eq('date', day).limit(PAGE))
  const targets = await optionalRow(() => db.from('day_targets').select('calories, protein_g, water_ml').eq('user_id', userId).maybeSingle())
  return { food, water, targets }
}

async function readDoses(db: Db, userId: string, day: string): Promise<DataRow[]> {
  // 160's own rule of a dose's status (taken, skipped, missed …), asked as of the end of the day.
  const { data, error } = await db.rpc('supplement_doses', { p_user: userId, p_from: day, p_to: day, p_now: osloMidnight(shiftDay(day, 1)).toISOString() })
  if (error) {
    if (MISSING_FUNCTION.has(error.code ?? '')) return []
    throw new Error(`read failed ${error.code ?? ''}`.trim())
  }
  return Array.isArray(data) ? (data as DataRow[]) : []
}

async function readJob(db: Db, userId: string, day: string): Promise<DayRows['job']> {
  const block = await db.from('schedule_blocks').select('id, title').eq('user_id', userId).eq('is_job', true).eq('category', 'work').limit(1)
  if (block.error) {
    // Before 225 (no My job): no job day.
    if (MISSING_COLUMN.has(block.error.code ?? '') || MISSING_TABLE.has(block.error.code ?? '')) return null
    throw new Error(`read failed ${block.error.code ?? ''}`.trim())
  }
  const job = Array.isArray(block.data) ? (block.data as DataRow[])[0] : undefined
  if (!job || typeof job.id !== 'string') return null
  // A past day's task exists when the day was a work day (156 made it, and closed it as missed when unticked).
  const task = await optionalRow(() => db.from('tasks').select('id, status, closed_reason, details').eq('user_id', userId)
    .eq('schedule_block_id', job.id).eq('occurrence_date', day).limit(1).maybeSingle())
  // The job's days before (their logs): the usual In and Out, by the Diary's own rule (dayCompare.usualWorkDay).
  const history = await optionalRows(() => db.from('tasks').select('schedule_block_id, occurrence_date, status, details').eq('user_id', userId)
    .eq('schedule_block_id', job.id).gte('occurrence_date', shiftDay(day, -COMPARE.workDays)).lt('occurrence_date', day).order('occurrence_date').limit(PAGE))
  return { id: job.id, title: typeof job.title === 'string' ? job.title : 'Work', task, history }
}

async function readDayTasks(db: Db, userId: string, day: string): Promise<DataRow[]> {
  return (await allRows((a, b) => db.from('tasks').select('id, title, status, closed_reason, completed_at, schedule_block_id, occurrence_date, source_type')
    .eq('user_id', userId).in('status', ['done', 'cancelled']).gte('completed_at', osloMidnight(shiftDay(day, -7)).toISOString())
    .lt('completed_at', osloMidnight(shiftDay(day, 1)).toISOString()).order('completed_at').range(a, b))).rows
}

async function readFreeTime(db: Db, userId: string, day: string): Promise<{ watches: DataRow[]; reading: DataRow[]; books: DataRow[]; game: DataRow | null }> {
  const range = dayRange(day)
  const watches = await optionalRows(() => db.from('media_watches')
    .select('kind, watched_at, season_number, episode_number, movie:user_movie_entries(movie:movies(title, tmdb_id)), tv_series(title, tmdb_id)')
    .eq('user_id', userId).gte('watched_at', range.startAt).lt('watched_at', range.endAt).order('watched_at').limit(PAGE))
  const reading = await optionalRows(() => db.from('reading_page_events').select('book_id, started_at, duration_seconds')
    .eq('user_id', userId).gte('started_at', range.startAt).lt('started_at', range.endAt).order('started_at').limit(PAGE))
  const ids = unique(reading.map(r => r.book_id)).slice(0, PAGE)
  const books = ids.length ? await optionalRows(() => db.from('books').select('id, title').eq('user_id', userId).in('id', ids).limit(PAGE)) : []
  let game: DataRow | null = null
  try {
    game = await optionalRow(() => db.from('games').select('title, last_played_at').eq('user_id', userId)
      .gte('last_played_at', range.startAt).lt('last_played_at', range.endAt).neq('play_status', 'hidden')
      .order('last_played_at', { ascending: false }).limit(1).maybeSingle())
  } catch (error) {
    // Before 096 (no last_played_at): no game.
    if (!/42703|PGRST204/.test(String((error as Error)?.message ?? ''))) throw error
  }
  return { watches, reading, books, game }
}

/** The day's slots that have a task (time_blocks dated the day, with the task's status): a done one is told at its time. */
async function readBlocks(db: Db, userId: string, day: string): Promise<DataRow[]> {
  return optionalRows(() => db.from('time_blocks').select('id, date, start_time, title, task_id, schedule_block_id, task:tasks(status, source_type, user_id)')
    .eq('user_id', userId).eq('date', day).not('task_id', 'is', null).order('start_time').limit(PAGE))
}

/**
 * The day's facts: every section read and worked out on its own. A section that cannot be read is named in `unreadable`
 * (its facts are left out and the text says so); the others carry on.
 */
export async function readDayFacts(db: Db, userId: string, day: string, synced: boolean): Promise<DayFacts> {
  const unreadable: string[] = []
  const section = async <T>(names: string[], fallback: T, run: () => Promise<T>): Promise<T> => {
    try { return await run() } catch { unreadable.push(...names); return fallback }
  }
  const [sleep, confirmed, metrics, bodyweight, training, watch, food, doses, job, tasks, free, checks, words, slots] = await Promise.all([
    section(['sleep'], [] as DataRow[], async () => (await allRows((a, b) => db.from('health_metrics').select('value, date, source, recorded_at')
      .eq('user_id', userId).eq('metric_name', 'sleep_analysis').gte('date', shiftDay(day, -STORY_LIMITS.sleepDaysBefore)).lte('date', shiftDay(day, 1))
      .order('recorded_at', { ascending: true }).order('id', { ascending: true }).range(a, b))).rows),
    section([], false, async () => !!(await optionalRow(() => db.from('sleep_night_confirmations').select('night_date').eq('user_id', userId).eq('night_date', day).maybeSingle()))),
    section(['body'], [] as DataRow[], async () => (await allRows((a, b) => db.from('health_metrics').select('metric_name, date, unit, value, recorded_at, source')
      .eq('user_id', userId).in('metric_name', ['step_count', 'active_energy', 'resting_heart_rate', 'heart_rate_variability'])
      .gte('date', shiftDay(day, -7)).lte('date', day).order('recorded_at', { ascending: true }).order('id', { ascending: true }).range(a, b))).rows),
    section(['body'], { scale: [], report: [], hevy: [] } as DayRows['bodyweight'], () => readBodyweight(db, userId, day)),
    section(['workouts'], { workouts: [], exercises: [], sets: [], templates: [], secondaries: [] } as DayRows['training'], () => readTraining(db, userId, dayRange(day))),
    section(['workouts'], [] as DataRow[], () => readWatchWorkouts(db, userId, day)),
    section(['food'], { food: [], water: [], targets: null } as Awaited<ReturnType<typeof readDayFood>>, () => readDayFood(db, userId, day)),
    section(['supplements'], [] as DataRow[], () => readDoses(db, userId, day)),
    section(['work'], null as DayRows['job'], () => readJob(db, userId, day)),
    section(['tasks'], [] as DataRow[], () => readDayTasks(db, userId, day)),
    section(['free_time'], { watches: [], reading: [], books: [], game: null } as Awaited<ReturnType<typeof readFreeTime>>, () => readFreeTime(db, userId, day)),
    section(['checks'], [] as DataRow[], () => optionalRows(() => db.from('diary_checks').select('check_code, answer, note').eq('user_id', userId).eq('day', day).order('created_at').limit(50))),
    section(['words'], null as string | null, async () => {
      const row = await optionalRow(() => db.from('diary_entries').select('body').eq('user_id', userId).eq('day', day).maybeSingle())
      return row && typeof row.body === 'string' ? row.body : null
    }),
    section(['tasks'], [] as DataRow[], () => readBlocks(db, userId, day)),
  ])
  const rows: DayRows = {
    user_id: userId, day, synced, sleep, confirmed, metrics, bodyweight, training, watch, food: food.food, water: food.water, targets: food.targets, doses, job,
    tasks, watches: free.watches, reading: free.reading, books: free.books, game: free.game, checks, words, blocks: slots,
  }
  return dayFacts(rows, [...new Set(unreadable)])
}
