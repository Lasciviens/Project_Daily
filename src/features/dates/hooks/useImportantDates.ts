import { queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchImportantDates } from '../api/datesApi'
import type { ImportantDate } from '../types'

// One read of a short list for every surface — the page, the popup, a day, the month, Home's brief: each works out its own
// days from it (dateRules.ts). The writes are apart (useImportantDateWrites): Home and Personal only read.
export const importantDatesQuery = () => queryOptions({ queryKey: qk.dates.all, queryFn: fetchImportantDates, staleTime: STALE.default })

export function useImportantDates({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...importantDatesQuery(), enabled })
}

/** One date by id (null once the list has loaded without it). */
export function useImportantDate(id: string | null) {
  return useQuery({ ...importantDatesQuery(), enabled: id !== null, select: (rows: ImportantDate[]) => rows.find(d => d.id === id) ?? null })
}
