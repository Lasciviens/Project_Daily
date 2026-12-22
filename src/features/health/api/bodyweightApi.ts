import { supabase } from '../../../integrations/supabase/client'
import { localDayOf } from '../../../shared/utils/dateUtils'
import {
  APPLE_BODY_METRICS, mergeBodyweight, splitAppleBodyRows, type BodyweightPoint, type BodyweightReading,
} from '../bodyweight'
import { fetchAllPages, fetchHealthMetricsBatch, fetchLatestHealthValue, fetchNewestHealthMetricRows, type HealthMetric } from './healthApi'

// Reads for the ONE bodyweight series (see bodyweight.ts for the precedence
// and why). Three tables, each read on its own and never joined in SQL:
//   health_metrics           — the smart scale via Apple Health (weight, body
//                              fat %, lean mass), minus rows Hevy wrote there
//   body_composition_reports — the scale's photo-imported reports
//   hevy_body_measurements   — weights typed into Hevy (date column)

function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string }
  return x?.code === '42P01' || x?.code === 'PGRST205' || /Could not find the table/i.test(x?.message ?? '')
}

// numeric columns normally arrive as JSON numbers; coerce defensively so a
// string never silently fails the kg sanity guard.
function num(v: unknown): number | null {
  if (v == null) return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

// The local day a date string starts on, as an instant (measured_at is a
// timestamptz; `date` columns are local days already).
function localMidnightIso(date: string, addDays = 0): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d + addDays).toISOString()
}

// Each source's row as the series reads it, and its reading — written once, for a range of days (the series) and
// for the newest day (fetchLatestBodyweight).
const HEVY_COLUMNS = 'date, weight_kg, fat_percent, lean_mass_kg, updated_at'
type HevyRow = { date: string; weight_kg: unknown; fat_percent: unknown; lean_mass_kg: unknown; updated_at: string | null }
const hevyReading = (r: HevyRow): BodyweightReading =>
  ({ date: r.date, at: r.updated_at ?? `${r.date}T12:00:00Z`, kg: num(r.weight_kg), fatPct: num(r.fat_percent), leanKg: num(r.lean_mass_kg) })

const REPORT_COLUMNS = 'id, measured_at, weight_kg, body_fat_percent, lean_body_mass_kg'
type ReportRow = { id: string; measured_at: string; weight_kg: unknown; body_fat_percent: unknown; lean_body_mass_kg: unknown }
const reportReading = (r: ReportRow): BodyweightReading => ({
  date: localDayOf(r.measured_at) ?? r.measured_at.slice(0, 10), at: r.measured_at,
  kg: num(r.weight_kg), fatPct: num(r.body_fat_percent), leanKg: num(r.lean_body_mass_kg),
})

// The Health page's year view reads two years (the year and the one before),
// so both reads page past PostgREST's 1,000-row cap.
async function readHevy(from: string, to: string): Promise<BodyweightReading[]> {
  const rows = await fetchAllPages<HevyRow>(
    (f, t, withCount) => supabase
      .from('hevy_body_measurements')
      .select(HEVY_COLUMNS, withCount ? { count: 'exact' } : undefined)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('id', { ascending: true })
      .range(f, t))
  return rows.map(hevyReading)
}

async function readReport(from: string, to: string): Promise<BodyweightReading[]> {
  let rows: ReportRow[]
  try {
    rows = await fetchAllPages<ReportRow>((f, t, withCount) => supabase
      .from('body_composition_reports')
      .select(REPORT_COLUMNS, withCount ? { count: 'exact' } : undefined)
      .gte('measured_at', localMidnightIso(from))
      .lt('measured_at', localMidnightIso(to, 1))
      .order('measured_at', { ascending: true })
      .order('id', { ascending: true })
      .range(f, t))
  } catch (error) {
    // Migration 085 may not be applied: no report readings rather than no series.
    if (isMissingTable(error)) return []
    throw error
  }
  return rows.map(reportReading)
}

/** How the scale's Apple Health rows are read: from the table, or (useBodyweightSeries) through the query cache,
 *  so the same metrics and days read elsewhere on the screen at the same time share one request. */
export type MetricBatchReader = (metricNames: readonly string[], from: string, to: string) => Promise<Record<string, HealthMetric[]>>

/** The scale's Apple Health rows by metric → readings: every row keeps its own instant and source, so the split can
 *  tell the scale's rows from ones Hevy wrote. */
function appleReadings(byMetric: Record<string, HealthMetric[]>): { scale: BodyweightReading[]; hevy: BodyweightReading[] } {
  const rows = Object.values(byMetric).flat().map(r => ({
    metric: r.metric_name, date: r.date, at: r.recorded_at, source: r.source,
    qty: typeof r.value?.qty === 'number' ? r.value.qty : null,
  }))
  return splitAppleBodyRows(rows)
}

// One request for all three metrics.
async function readApple(from: string, to: string, readBatch: MetricBatchReader): Promise<{ scale: BodyweightReading[]; hevy: BodyweightReading[] }> {
  return appleReadings(await readBatch(APPLE_BODY_METRICS, from, to))
}

/** Every day in [from, to] with a weight, one point per day, tagged with the
 *  source that won the day. */
export async function fetchBodyweightSeries(
  from: string, to: string, readBatch: MetricBatchReader = fetchHealthMetricsBatch,
): Promise<BodyweightPoint[]> {
  const [hevy, report, apple] = await Promise.all([readHevy(from, to), readReport(from, to), readApple(from, to, readBatch)])
  return mergeBodyweight({ scale: apple.scale, report, hevy: [...hevy, ...apple.hevy] }, { from, to })
}

/** How many of each source's newest rows the one round reads. A day's weigh-ins are a few rows (the scale writes
 *  three per weigh-in into Apple Health); a newest day that holds more than this is read again whole (below). */
const NEWEST_ROWS = { hevy: 20, report: 20, apple: 60 } as const

/**
 * The newest merged weight on or before `onOrBefore` (default: ever) — in one round trip (owner, 22.12.2026: "Yes,
 * fix the bodyweight read too"; it was two: each source's newest day first, then that day from every source, and
 * the Diary's list waits for it).
 *
 * The newest DAY wins and the source precedence only settles a same-day tie, as before: each source's newest day
 * is still found by its own read (Hevy's newest weight, the newest report, Apple Health's newest numeric weight).
 * What is new is that the same round also reads each source's newest rows — newest day first — so the winning
 * day's rows are already here and are merged exactly as the series merges them (same rows, same order, same
 * `mergeBodyweight`). They are provably all of that day's rows when a source's answer is not full, or reaches a row
 * older than the day; only when neither holds for a source (more rows on the newest day than `NEWEST_ROWS`) is the
 * day read once more whole — the second round it always was before.
 */
export async function fetchLatestBodyweight(onOrBefore?: string): Promise<BodyweightPoint | null> {
  let hevyQ = supabase.from('hevy_body_measurements').select('date').not('weight_kg', 'is', null)
  let hevyRowsQ = supabase.from('hevy_body_measurements').select(HEVY_COLUMNS)
  let reportRowsQ = supabase.from('body_composition_reports').select(REPORT_COLUMNS)
  if (onOrBefore) {
    hevyQ = hevyQ.lte('date', onOrBefore)
    hevyRowsQ = hevyRowsQ.lte('date', onOrBefore)
    reportRowsQ = reportRowsQ.lt('measured_at', localMidnightIso(onOrBefore, 1))
  }

  const [hevyRes, hevyRowsRes, reportRes, apple, appleRows] = await Promise.all([
    hevyQ.order('date', { ascending: false }).limit(1),
    // Inside a day in the series' own order (id), so the merge sees the rows as it does there.
    hevyRowsQ.order('date', { ascending: false }).order('id', { ascending: true }).limit(NEWEST_ROWS.hevy),
    // Newest first: its first row is the newest report, and a day's rows turned round are in the series' order.
    reportRowsQ.order('measured_at', { ascending: false }).order('id', { ascending: false }).limit(NEWEST_ROWS.report),
    fetchLatestHealthValue('weight_body_mass', onOrBefore),
    fetchNewestHealthMetricRows(APPLE_BODY_METRICS, onOrBefore, NEWEST_ROWS.apple),
  ])
  if (hevyRes.error) throw hevyRes.error
  if (hevyRowsRes.error) throw hevyRowsRes.error
  // Migration 085 may not be applied: no report readings rather than no weight.
  if (reportRes.error && !isMissingTable(reportRes.error)) throw reportRes.error
  const hevyRows = (hevyRowsRes.data ?? []) as HevyRow[]
  const reportRows = reportRes.error ? [] : (reportRes.data ?? []) as ReportRow[]

  const candidates: string[] = []
  const hevyDate = (hevyRes.data?.[0] as { date?: string } | undefined)?.date
  if (hevyDate) candidates.push(hevyDate)
  const reportDate = localDayOf(reportRows[0]?.measured_at)
  if (reportDate) candidates.push(reportDate)
  if (apple) candidates.push(apple.date)
  if (!candidates.length) return null
  const newest = candidates.sort().at(-1) as string

  // That one day from every source, so precedence (and fat %) apply. A source's rows hold all of the day when the
  // answer was not full or goes back past the day.
  const dayStart = Date.parse(localMidnightIso(newest)), dayEnd = Date.parse(localMidnightIso(newest, 1))
  const whole =
    (hevyRows.length < NEWEST_ROWS.hevy || (hevyRows.at(-1) as HevyRow).date < newest)
    && (reportRows.length < NEWEST_ROWS.report || Date.parse((reportRows.at(-1) as ReportRow).measured_at) < dayStart)
    && (appleRows.length < NEWEST_ROWS.apple || (appleRows.at(-1) as HealthMetric).date < newest)
  if (!whole) return (await fetchBodyweightSeries(newest, newest)).at(-1) ?? null

  const hevy = hevyRows.filter(r => r.date === newest).map(hevyReading)
  const report = reportRows
    .filter(r => { const at = Date.parse(r.measured_at); return at >= dayStart && at < dayEnd })
    .reverse().map(reportReading)
  // As the series' batch hands them over: by metric, each oldest first.
  const byMetric: Record<string, HealthMetric[]> = {}
  for (const m of APPLE_BODY_METRICS) byMetric[m] = []
  for (const r of appleRows.filter(row => row.date === newest).reverse()) (byMetric[r.metric_name] ??= []).push(r)
  const fromApple = appleReadings(byMetric)
  return mergeBodyweight({ scale: fromApple.scale, report, hevy: [...hevy, ...fromApple.hevy] }, { from: newest, to: newest }).at(-1) ?? null
}
