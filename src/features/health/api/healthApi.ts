import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import { unpackMetricPoints } from './metricPoints'

/** A workout row without `raw` — what the list needs. */
export interface HealthWorkoutSummary {
  id:               string
  name:             string
  start_time:       string | null
  end_time:         string | null
  duration_seconds: number | null
  active_energy_kj: number | null
  total_energy_kj:  number | null
  /** `raw.activeEnergyBurned` alone (a number or { qty, units }): its units say
   *  what active_energy_kj holds, for workoutRaw.energyKcal. */
  active_energy_raw?: unknown
  avg_heart_rate:   number | null
  min_heart_rate:   number | null
  max_heart_rate:   number | null
  /** The Hevy workout this row is (211, worked out by the database); undefined on a database before 211. */
  hevy_workout_id?: string | null
  /** Who wrote it to Apple Health: raw.source.identifier ('com.hevyapp.hevy', 'com.apple.health.…'); null on an
   *  older row. Never the source's name (the Watch's device name is never stored or shown). */
  source_app?:      string | null
}

export interface HealthWorkout extends HealthWorkoutSummary {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- free-form HAE jsonb, read defensively
  raw:              Record<string, any>
}

export interface HealthMetric {
  id:          string
  metric_name: string
  date:        string
  recorded_at: string
  unit:        string | null
  source:      string
  // Not selected by the chart reads (see METRIC_COLUMNS); kept optional so
  // fixtures and older callers still type-check.
  user_id?:    string
  source_family?: 'apple' | 'manual'
  synced_at?:  string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- free-form HAE jsonb, read defensively
  value:       Record<string, any>
}

// Only what the aggregation reads. `select('*')` also pulled user_id,
// synced_at and source_family on every one of tens of thousands of rows.
const METRIC_COLUMNS = 'id,metric_name,date,recorded_at,unit,source,value'
const WORKOUT_SUMMARY_COLUMNS = 'id,name,start_time,end_time,duration_seconds,active_energy_kj,total_energy_kj,active_energy_raw:raw->activeEnergyBurned,avg_heart_rate,min_heart_rate,max_heart_rate,hevy_workout_id,source_app:raw->source->>identifier'
/** Before 211 (no hevy_workout_id): the readers fall back to the overlap rule. Remove once 211 has been live a while. */
const WORKOUT_SUMMARY_COLUMNS_BEFORE_211 = WORKOUT_SUMMARY_COLUMNS.replace(',hevy_workout_id', '')
const isBefore211 = (e: unknown) => !!e && typeof e === 'object' && ['42703', 'PGRST204'].includes((e as { code?: string }).code ?? '')

// Supabase/PostgREST caps every response at this many rows server-side
// (confirmed: an explicit Range header asking for more still comes back
// capped) — a client-side .limit() alone can't ask for more than this.
const MAX_ROWS_PER_PAGE = 1000

// Every page past the first is requested at once: the first page returns the
// exact row count, so the remaining ranges are known up front. A month of
// minute-grain heart rate (~43k rows) used to be ~44 sequential requests.
//
// Pages are ordered by (recorded_at, id). recorded_at alone is not unique —
// the documented re-delivery pattern puts the same hour under two source
// strings — and Postgres gives no stable order inside a tie across separate
// LIMIT/OFFSET requests, so a tie straddling a page boundary could return one
// row twice and skip another (H-09). `id` makes the order total.
type PageQuery = (from: number, to: number, withCount: boolean) => PromiseLike<{
  data: unknown[] | null
  error: unknown
  count?: number | null
}>

export async function fetchAllPages<T>(page: PageQuery): Promise<T[]> {
  const first = await page(0, MAX_ROWS_PER_PAGE - 1, true)
  if (first.error) throw first.error
  const rows = (first.data ?? []) as T[]
  if (rows.length < MAX_ROWS_PER_PAGE) return rows
  if (first.count == null) {
    // No count came back: page sequentially rather than stop at 1000 rows.
    for (let o = MAX_ROWS_PER_PAGE; ; o += MAX_ROWS_PER_PAGE) {
      const r = await page(o, o + MAX_ROWS_PER_PAGE - 1, false)
      if (r.error) throw r.error
      const chunk = (r.data ?? []) as T[]
      rows.push(...chunk)
      if (chunk.length < MAX_ROWS_PER_PAGE) return rows
    }
  }
  const total = first.count
  if (total <= rows.length) return rows
  const offsets: number[] = []
  for (let o = MAX_ROWS_PER_PAGE; o < total; o += MAX_ROWS_PER_PAGE) offsets.push(o)
  const rest = await Promise.all(offsets.map(o => page(o, o + MAX_ROWS_PER_PAGE - 1, false)))
  for (const r of rest) {
    if (r.error) throw r.error
    rows.push(...((r.data ?? []) as T[]))
  }
  return rows
}

/** Set once the database answered that it has no health_metric_points: this session then reads by pages. */
let pointsFunctionMissing = false

/** One answer can't hold the read: past 245's bounds (54000), or it ran out of time (57014) where a page may not. */
const POINTS_TOO_MANY = ['54000', '57014']

/**
 * Raw points of some metrics over [fromDate, toDate], whole, in ONE request (health_metric_points, 245): paging them
 * took 5–14 requests in two rounds for a half-year of one hourly metric. Null when this read can't be answered that
 * way — the function isn't there (a page opened during a deploy), the read is too big for one answer, or the answer
 * has another shape: the caller then reads by pages. Any other failure is the read's own error.
 * Asked with GET, like the paged read: supabase-js tries a GET again after a lost connection, never a POST.
 */
async function fetchPointsWhole(metricNames: readonly string[], fromDate: string, toDate: string): Promise<Record<string, HealthMetric[]> | null> {
  if (pointsFunctionMissing) return null
  const { data, error } = await supabase.rpc('health_metric_points', { p_metrics: [...metricNames], p_from: fromDate, p_to: toDate }, { get: true })
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') { pointsFunctionMissing = true; return null }
    if (POINTS_TOO_MANY.includes(error.code)) return null
    throw error
  }
  return unpackMetricPoints(data, metricNames, fromDate)
}

/** The same points page by page (PostgREST answers at most 1,000 rows a request; a cut answer used to lose the most
 *  recent days). Only when fetchPointsWhole can't: a database before 245, or a read past its bounds. */
function fetchPointsPaged(metricNames: readonly string[], fromDate: string, toDate: string): Promise<HealthMetric[]> {
  return fetchAllPages<HealthMetric>((from, to, withCount) => {
    const read = supabase
      .from('health_metrics')
      .select(METRIC_COLUMNS, withCount ? { count: 'exact' } : undefined)
    return (metricNames.length === 1 ? read.eq('metric_name', metricNames[0]) : read.in('metric_name', [...metricNames]))
      .gte('date', fromDate)
      .lte('date', toDate)
      .order('recorded_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  })
}

// All points (any source) for one metric within a date range — the input of
// every daily/hourly series. Ordered ascending so callers can group by day
// without re-sorting.
export async function fetchHealthMetricSeries(
  metricName: string,
  fromDate: string,
  toDate: string,
): Promise<HealthMetric[]> {
  const whole = await fetchPointsWhole([metricName], fromDate, toDate)
  return whole ? whole[metricName] : fetchPointsPaged([metricName], fromDate, toDate)
}

/** Several metrics in one request — the mini-card grids used to fire one
 *  paginated query per card (~21 for the Steps view). Grouped by metric. */
export async function fetchHealthMetricsBatch(
  metricNames: readonly string[],
  fromDate: string,
  toDate: string,
): Promise<Record<string, HealthMetric[]>> {
  if (!metricNames.length) return {}
  const whole = await fetchPointsWhole(metricNames, fromDate, toDate)
  if (whole) return whole
  const out: Record<string, HealthMetric[]> = {}
  for (const m of metricNames) out[m] = []
  for (const r of await fetchPointsPaged(metricNames, fromDate, toDate)) (out[r.metric_name] ??= []).push(r)
  return out
}

/** The newest rows of several metrics on or before `onOrBefore` (default: ever), at most `limit`: the newest DAY
 *  first, inside a day the newest instant first (`id` makes the order total). So when the answer holds a row older
 *  than some day — or fewer rows than `limit` — it holds every row of that day (the newest bodyweight reads its
 *  day this way, without knowing the day beforehand). */
export async function fetchNewestHealthMetricRows(metricNames: readonly string[], onOrBefore: string | undefined, limit: number): Promise<HealthMetric[]> {
  let q = supabase
    .from('health_metrics')
    .select(METRIC_COLUMNS)
    .in('metric_name', [...metricNames])
  if (onOrBefore) q = q.lte('date', onOrBefore)
  const { data, error } = await q
    .order('date', { ascending: false })
    .order('recorded_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)
  if (error) throw error
  return (data ?? []) as HealthMetric[]
}

export interface LatestHealthValue { value: number; date: string; recordedAt: string; unit: string | null }

const KJ_PER_KCAL = 4.184
function numericQty(row: HealthMetric): number | null {
  const q = row.value?.qty
  if (typeof q !== 'number' || !Number.isFinite(q)) return null
  const energy = row.metric_name === 'active_energy' || row.metric_name === 'basal_energy_burned'
  return energy && row.unit?.toLowerCase().includes('kj') ? q / KJ_PER_KCAL : q
}

/** The newest reading EVER of a point-in-time metric (VO2 max, 6-minute walk,
 *  resting HR…), on or before `onOrBefore` when given. A window-bound read
 *  showed "—" on most days because Apple writes VO2 max only after qualifying
 *  outdoor walks/runs (H-04). Reads a few rows so a stray non-numeric row
 *  can't hide the real one. */
export async function fetchLatestHealthValue(metricName: string, onOrBefore?: string): Promise<LatestHealthValue | null> {
  let q = supabase
    .from('health_metrics')
    .select(METRIC_COLUMNS)
    .eq('metric_name', metricName)
  if (onOrBefore) q = q.lte('date', onOrBefore)
  const { data, error } = await q
    .order('recorded_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(5)
  if (error) throw error
  for (const row of (data ?? []) as HealthMetric[]) {
    const value = numericQty(row)
    if (value != null) return { value, date: row.date, recordedAt: row.recorded_at, unit: row.unit }
  }
  return null
}

export async function fetchLatestHealthValues(
  metricNames: readonly string[],
  onOrBefore?: string,
): Promise<Record<string, LatestHealthValue | null>> {
  const entries = await Promise.all(metricNames.map(async m => [m, await fetchLatestHealthValue(m, onOrBefore)] as const))
  return Object.fromEntries(entries)
}

// Local midnight of a 'yyyy-MM-dd' day as an instant — start_time is a
// timestamptz, so a date window has to become a real instant range.
function localMidnightIso(date: string, addDays = 0): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d + addDays).toISOString()
}

/** Workouts that started inside [from, to] (local days), newest first, without
 *  the `raw` payload — the list used to download every HR curve and GPS route
 *  even while collapsed (H-07). Every page: a `.limit(200)` over every kind
 *  left a year's "Other workouts (N)" short once strength sessions filled it. */
export async function fetchHealthWorkoutSummaries(fromDate: string, toDate: string): Promise<HealthWorkoutSummary[]> {
  try {
    return await fetchWorkoutSummaryPages(WORKOUT_SUMMARY_COLUMNS, fromDate, toDate)
  } catch (e) {
    if (!isBefore211(e)) throw e
    return fetchWorkoutSummaryPages(WORKOUT_SUMMARY_COLUMNS_BEFORE_211, fromDate, toDate)
  }
}

function fetchWorkoutSummaryPages(columns: string, fromDate: string, toDate: string): Promise<HealthWorkoutSummary[]> {
  return fetchAllPages<HealthWorkoutSummary>((from, to, withCount) =>
    supabase
      .from('health_workouts')
      .select(columns, withCount ? { count: 'exact' } : undefined)
      .gte('start_time', localMidnightIso(fromDate))
      .lt('start_time', localMidnightIso(toDate, 1))
      .order('start_time', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to))
}

/** One workout with `raw`, read only when its detail opens. */
export async function fetchHealthWorkout(id: string): Promise<HealthWorkout | null> {
  const { data, error } = await supabase
    .from('health_workouts')
    .select(`${WORKOUT_SUMMARY_COLUMNS},raw`)
    .eq('id', id)
    .maybeSingle()
  if (error && isBefore211(error)) {
    const again = await supabase.from('health_workouts').select(`${WORKOUT_SUMMARY_COLUMNS_BEFORE_211},raw`).eq('id', id).maybeSingle()
    if (again.error) throw again.error
    return (again.data as HealthWorkout | null) ?? null
  }
  if (error) throw error
  return (data as HealthWorkout | null) ?? null
}

export interface ManualSleepInput {
  date:             string // the night this sleep is attributed to
  totalHours:       number
  stageProportions: { deep: number; core: number; rem: number } | null // null → use DEFAULT_STAGE_SPLIT
}

// Typical adult sleep-stage split (Apple's own published averages) — used
// only when there's no real Watch-tracked history yet to estimate from.
const DEFAULT_STAGE_SPLIT = { deep: 0.15, core: 0.60, rem: 0.25 }

// Logs (or corrects) a night as source: 'manual', as separate Deep/Core/REM
// rows — matching the same raw per-segment shape real Watch data arrives
// in, so every existing aggregation/render path (stage bar, totals, trend
// chart) handles it identically without special-casing. Stage hours are
// the entered total split by `stageProportions` (the user's own historical
// average, computed by the caller) rather than one undifferentiated
// "Asleep" bucket.
//
// Upsert, not insert: `recorded_at` is deterministic per (date, stage), so
// re-submitting a correction for a night lands on the exact same 3 rows and
// overwrites them. Apple's own rows for that date have a different `source`
// and different real `recorded_at` timestamps, so they're never touched.
//
// source_family: 'manual' is written explicitly — the column defaults to
// 'apple', so every manual correction used to be labelled Apple (H-19).
export async function upsertManualSleepEntry(input: ManualSleepInput): Promise<void> {
  const user = await requireUser()
  const split = input.stageProportions ?? DEFAULT_STAGE_SPLIT
  const baseMs = new Date(`${input.date}T08:00:00`).getTime()

  const rows = (['Deep', 'Core', 'REM'] as const).map((stage, i) => ({
    user_id:       user.id,
    metric_name:   'sleep_analysis',
    date:          input.date,
    // Staggered by a second each so the (user_id, metric_name, recorded_at,
    // source) unique index doesn't collide across the 3 stage rows.
    recorded_at:   new Date(baseMs + i * 1000).toISOString(),
    unit:          'hr',
    source:        'manual',
    source_family: 'manual',
    value: {
      value:  stage,
      qty:    input.totalHours * (stage === 'Deep' ? split.deep : stage === 'Core' ? split.core : split.rem),
      source: 'manual',
    },
  }))

  const { error } = await supabase
    .from('health_metrics')
    .upsert(rows, { onConflict: 'user_id,metric_name,recorded_at,source' })
  if (error) throw error
}
