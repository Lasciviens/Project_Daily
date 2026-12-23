import type { HealthMetric } from './healthApi'
import { shiftDateStr } from '../../../shared/utils/dateUtils'

// health_metric_points (245) answers a metric's raw rows as columns, with repeated text sent once. Here they become
// the same HealthMetric rows, in the same order, as the table's own read gives (scripts/verify-health-points.cjs
// compares the two field for field).

const isList = (v: unknown): v is unknown[] => Array.isArray(v)

/** One metric's rows, or null when its columns don't fit together. */
function rowsOf(metric: string, answer: unknown, dayOf: (offset: number) => string): HealthMetric[] | null {
  if (!answer || typeof answer !== 'object') return null
  const { id, day, at, units, unit, sources, source, value } = answer as Record<string, unknown>
  if (![id, day, at, units, unit, sources, source, value].every(isList)) return null
  const ids = id as string[], days = day as number[], ats = at as string[], values = value as HealthMetric['value'][]
  const unitTexts = units as (string | null)[], unitAt = unit as number[], sourceTexts = sources as string[], sourceAt = source as number[]
  if ([days, ats, unitAt, sourceAt, values].some(c => c.length !== ids.length)) return null
  const rows: HealthMetric[] = []
  for (let i = 0; i < ids.length; i++) {
    const rowUnit = unitTexts[unitAt[i]], rowSource = sourceTexts[sourceAt[i]]
    if (!Number.isInteger(days[i]) || rowUnit === undefined || rowSource === undefined) return null
    rows.push({ id: ids[i], metric_name: metric, date: dayOf(days[i]), recorded_at: ats[i], unit: rowUnit, source: rowSource, value: values[i] })
  }
  return rows
}

/** The answer's rows for each metric asked (a metric without rows: an empty list), or null when the answer is not
 *  the shape 245 gives — the caller then reads the table itself, never a guessed list. */
export function unpackMetricPoints(answer: unknown, metricNames: readonly string[], fromDate: string): Record<string, HealthMetric[]> | null {
  if (!answer || typeof answer !== 'object' || isList(answer)) return null
  const byMetric = answer as Record<string, unknown>
  const days = new Map<number, string>()
  const dayOf = (offset: number) => {
    let d = days.get(offset)
    if (d === undefined) days.set(offset, d = shiftDateStr(fromDate, offset))
    return d
  }
  const out: Record<string, HealthMetric[]> = {}
  for (const metric of metricNames) {
    const rows = metric in byMetric ? rowsOf(metric, byMetric[metric], dayOf) : []
    if (!rows) return null
    out[metric] = rows
  }
  return out
}
