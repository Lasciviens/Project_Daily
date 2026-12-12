import { useMemo } from 'react'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { localDayOf } from '../../../shared/utils/dateUtils'
import { localDayBoundsIso } from '../../training/workoutDates'
import { fetchWatchesInRange } from '../api/watchesApi'

/** Shared options (Personal → Month prefetches its neighbouring months with them). `from`/`to`: yyyy-MM-dd, both in. */
export const watchesBetweenQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.media.watchRange(from, to),
  queryFn: () => { const b = localDayBoundsIso(from, to); return fetchWatchesInRange(b.fromISO, b.toISO) },
  staleTime: STALE.default,
})

/** Every dated watch from `from` to `to`, each on its own local day, with its title (a show's with its season and
 *  episode) — the month calendar's Media line and the header's day line: one ranged read of the watches, never the
 *  library (the year review's count, yearReview.watchesBetween). */
export function useWatchesBetween(from: string, to: string, { enabled = true }: { enabled?: boolean } = {}) {
  const q = useQuery({ ...watchesBetweenQuery(from, to), enabled })
  const watches = useMemo(
    () => (q.data ?? []).map(w => ({ ...w, day: localDayOf(w.at) ?? '' })).filter(w => w.day >= from && w.day <= to),
    [q.data, from, to],
  )
  return { loading: q.isLoading, failed: q.isError, watches }
}
