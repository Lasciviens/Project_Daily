import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchDiscoverPage, getGenres } from '../api/tmdbApi'
import { discoverKey, discoverRequest, type DiscoverFilters, type DiscoverTab } from '../discoverModel'
import { useTodayStr } from '../../../shared/hooks/useToday'

// TMDB pages hold 20; one step here is two of them, so "Show more" adds 40.
const TMDB_PAGES_PER_STEP = 2
const MAX_TMDB_PAGES = 26

/** A Discover list, step by step ("Show more" loads the next 40). */
export function useDiscoverList(tab: DiscoverTab, type: 'movie' | 'tv', filters: DiscoverFilters, providers: number[], enabled = true) {
  const today = useTodayStr()
  const args = (page: number) => {
    const r = discoverRequest(tab, type, filters, today, page, providers)
    return [r.path, r.params] as const
  }
  // Keyed on the exact request: an earlier key left out the vote floor and
  // hidden genres, so changing them showed the previous filters' list.
  return useInfiniteQuery({
    queryKey: qk.media.tmdbQuery('discover', tab, type, discoverKey(tab, type, filters, today, providers), today),
    queryFn: async ({ pageParam }) => {
      const first = (pageParam - 1) * TMDB_PAGES_PER_STEP + 1
      // The step's pages are asked together; one past the list's end (only the first page says where that is) is dropped, its error too.
      const asked = Array.from({ length: TMDB_PAGES_PER_STEP - 1 }, (_, i) => first + 1 + i).filter(n => n <= MAX_TMDB_PAGES)
        .map(n => ({ n, page: fetchDiscoverPage(...args(n)) }))
      for (const a of asked) a.page.catch(() => undefined)
      const head = await fetchDiscoverPage(...args(first))
      const rest = asked.filter(a => a.n <= head.total_pages)
      const more = await Promise.all(rest.map(a => a.page))
      return { ...head, page: pageParam, lastTmdbPage: first + rest.length, results: [head, ...more].flatMap(p => p.results) }
    },
    initialPageParam: 1,
    getNextPageParam: (last, all) => (last.lastTmdbPage < Math.min(last.total_pages, MAX_TMDB_PAGES) ? all.length + 1 : undefined),
    enabled: enabled && (tab !== 'services' || providers.length > 0),
    staleTime: STALE.hour,
  })
}

export function useGenres(type: 'movie' | 'tv', enabled: boolean) {
  return useQuery({ queryKey: qk.media.tmdbQuery('genres', type), queryFn: () => getGenres(type).then(r => r.genres), staleTime: STALE.day, enabled })
}
