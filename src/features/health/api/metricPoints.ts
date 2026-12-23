import type { HealthMetric } from './healthApi'
import { shiftDateStr } from '../../../shared/utils/dateUtils'

// health_metric_points (245) answers a metric's raw rows as columns, with repeated text sent once. Here they become
// the same HealthMetric rows, in the same order, as the table's own read gives (scripts/verify-health-points.cjs
// compares the two field for field).

type Texts = (string | null)[]
interface Columns { id: string[]; day: number[]; at: string[]; units: Texts; unit: number[]; sources: Texts; source: number[]; value: HealthMetric['value'][] }

/** The answer's rows for each metric asked (a metric without rows: an empty list), or null when the answer is not
 *  the shape 245 gives — the caller then reads the table itself, never a guessed list. */
export function unpackMetricPoints(answer: unknown, metricNames: readonly string[], fromDate: string): Record<string, HealthMetric[]> | null {
  // A list or a text would read as "no metric has rows".
  if (answer?.constructor !== Object) return null
  const days: string[] = []
  const out: Record<string, HealthMetric[]> = {}
  try {
    // A key nobody asked for is some other answer (an error's text), not "no rows".
    if (Object.keys(answer).some(k => !metricNames.includes(k))) return null
    for (const metric_name of metricNames) {
      const c = (answer as Record<string, Columns | undefined>)[metric_name]
      // Every column as long as the ids: a short id list would drop points without a word.
      if (c !== undefined && [c.day, c.at, c.unit, c.source, c.value].some(x => x.length !== c.id.length)) return null
      out[metric_name] = c ? c.id.map((id, i) => {
        const offset = c.day[i], recorded_at = c.at[i], unit = c.units[c.unit[i]], source = c.sources[c.source[i]], value = c.value[i]
        // JSON holds no undefined: one here is a column too short, or a place outside its texts.
        if (!Number.isInteger(offset) || recorded_at === undefined || unit === undefined || source == null || value === undefined) throw answer
        return { id, metric_name, date: days[offset] ??= shiftDateStr(fromDate, offset), recorded_at, unit, source, value }
      }) : []
    }
  } catch { return null }
  return out
}
