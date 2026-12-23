import { supabase } from '../../../integrations/supabase/client'
import { fetchAllPages } from '../api/healthApi'
import { shiftDateStr } from '../../../shared/utils/dateUtils'

// Eaten diary totals over a date range, for the goal report. A narrow read
// (date + calories + protein only) instead of fetchFoodLogRange's joined rows,
// and paginated: 56 days of a detailed diary can pass PostgREST's 1,000-row cap.
// Totals are the derived eaten macros (migration 106), so they already follow
// later recipe/ingredient edits.

export interface DiaryDayRow { date: string; calories: number | null; protein_g: number | null }

function isMissingStatus(e: unknown): boolean {
  const x = e as { code?: string; message?: string }
  return (x?.code === '42703' || x?.code === 'PGRST204') && /status/i.test(x?.message ?? '')
}

const PART_DAYS = 14

/**
 * A window whose rows are ordered by date first, read in parts of 14 days
 * asked at once: 28 days of a detailed diary pass 1,000 rows, so read whole
 * they needed a second round trip before the first number showed. Put after
 * each other, the parts are the same rows in the same order.
 */
export async function readByDays<T>(from: string, to: string, part: (from: string, to: string) => Promise<T[]>): Promise<T[]> {
  const parts: Promise<T[]>[] = []
  let start = from
  for (let end = shiftDateStr(start, PART_DAYS - 1); end < to; end = shiftDateStr(start, PART_DAYS - 1)) {
    parts.push(part(start, end))
    start = shiftDateStr(end, 1)
  }
  parts.push(part(start, to))
  return (await Promise.all(parts)).flat()
}

/** Every page of one part, the pages after the first asked at once (fetchAllPages). */
async function readPart(from: string, to: string): Promise<DiaryDayRow[]> {
  const read = (withStatus: boolean) => fetchAllPages<DiaryDayRow>((first, last, withCount) => {
    const base = supabase
      .from('food_log_entries')
      .select('date, calories, protein_g', withCount ? { count: 'exact' } : undefined)
      .gte('date', from)
      .lte('date', to)
    return (withStatus ? base.eq('status', 'eaten') : base)
      .order('date', { ascending: true })
      .order('id', { ascending: true })
      .range(first, last)
  })
  // Before migration 061 every row was eaten and the column didn't exist.
  return read(true).catch(e => { if (isMissingStatus(e)) return read(false); throw e })
}

export const fetchEatenDiaryRows = (from: string, to: string): Promise<DiaryDayRow[]> => readByDays(from, to, readPart)
