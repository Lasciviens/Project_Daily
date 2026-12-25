import { queryOptions } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { getSeasonDetails } from '../api/tmdbApi'

/** One season's episodes from TMDB: one read for the episode list, the air dates and what comes next. */
export const seasonQuery = (tvId: number, season: number) => queryOptions({
  queryKey: qk.media.tmdbQuery('season', tvId, season),
  queryFn: () => getSeasonDetails(tvId, season),
  staleTime: STALE.hour,
})
