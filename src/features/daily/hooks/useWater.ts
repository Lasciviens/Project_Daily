import { queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchWaterAmounts } from '../api/waterApi'

// Water intake for a day (ml). A tap shows at once everywhere the day's water is read (the tracker, Personal's Food box,
// Home's brief, the Diary): the writes are useWaterWrites.ts.

/** One amount logged; `tap` while its own write is on its way (shown, not stored yet). */
export interface WaterAmount { ml: number; tap?: number }

export const waterDayQuery = (date: string) => queryOptions({
  queryKey:  qk.water.day(date),
  queryFn:   async (): Promise<WaterAmount[]> => (await fetchWaterAmounts(date)).map(ml => ({ ml })),
  staleTime: STALE.live,
})

/** The day's amounts; an answer this device kept from before 25.12.2026 is only their total. */
export const amountsOf = (kept: unknown): WaterAmount[] =>
  Array.isArray(kept) ? kept as WaterAmount[] : typeof kept === 'number' && kept > 0 ? [{ ml: kept }] : []
const totalMl   = (day: WaterAmount[]) => amountsOf(day).reduce((sum, a) => sum + a.ml, 0)
const unsavedMl = (day: WaterAmount[]) => amountsOf(day).reduce((sum, a) => sum + (a.tap ? a.ml : 0), 0)

/** The day's total in ml, a tap on its way included. */
export function useWaterDay(date: string) {
  return useQuery({ ...waterDayQuery(date), select: totalMl })
}

/** How much of the day's total is still on its way to the database. */
export function useWaterUnsaved(date: string): number {
  return useQuery({ ...waterDayQuery(date), select: unsavedMl }).data ?? 0
}
