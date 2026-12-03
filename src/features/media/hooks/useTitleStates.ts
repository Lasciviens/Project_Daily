import { useQuery } from '@tanstack/react-query'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { fetchTitleStates } from '../api/titleStateApi'
import type { MediaType } from '../types'

/** The daily check's dates for these titles (one read shared by the bell, the bookmark and the Bookmarked list). */
export function useTitleStates(type: MediaType, tmdbIds: readonly number[], enabled = true) {
  return useQuery({
    queryKey: qk.mediaTitleState(type, tmdbIds),
    queryFn: () => fetchTitleStates(type, tmdbIds),
    enabled: enabled && tmdbIds.length > 0,
    staleTime: STALE.default,
  })
}
