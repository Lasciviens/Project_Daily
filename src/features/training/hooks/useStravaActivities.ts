import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchStravaActivities } from '../api/trainingApi'

type StravaRange = { limit?: number; type?: string; from?: string; to?: string }

/** Shared options: Personal → Month prefetches its neighbouring months with them. */
export const stravaActivitiesQuery = (opts: StravaRange = {}) => queryOptions({
  queryKey: qk.strava.activities(opts),
  queryFn:  () => fetchStravaActivities(opts),
  staleTime: STALE.default,
})

/** `from`/`to` are ISO instants on the activity's start. */
export function useStravaActivities(opts: StravaRange = {}, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...stravaActivitiesQuery(opts), placeholderData: keepPreviousData, enabled })
}
