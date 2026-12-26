import { keepPreviousData, useInfiniteQuery, useQueries, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import {
  searchMovies, searchTV,
  getTrendingMovies, getTrendingTV,
  getPopularMovies, getPopularTV,
  getMovieFull, getTVFull,
  getSimilarMovies, getSimilarTV,
  getSeasonDetails,
  getCollection, getBasic,
  getWatchProviders, discoverShort,
} from '../api/tmdbApi'

import { yearInWords } from '../searchYear'
import { typesOf } from '../typePick'
import { seasonQuery } from './seasonQuery'
import type { TMDBSearchMovie, TMDBSearchTV, TypePick } from '../types'

const key = qk.media.tmdbQuery

/**
 * TMDB search, 20 titles a page with Show more. Keeps the previous results on
 * screen while a refined query loads, so typing never flashes a skeleton.
 * TMDB looks for a year among the words in the titles only ("Wonder Woman 1984"
 * is one; "dune 2021" is not): when none of what it finds has it, it is asked
 * once more with the year as the year, and that answer stands if it has any.
 */
export function useSearchTitles(type: 'movie' | 'tv', query: string) {
  const q = query.trim()
  return useInfiniteQuery({
    queryKey: key('search', type, q),
    queryFn: async ({ pageParam: { page, byYear } }) => {
      const dated = yearInWords(q), ask = type === 'movie' ? searchMovies : searchTV
      const answer = (r: Awaited<ReturnType<typeof ask>>, byYear: boolean) => ({ page: r.page ?? page, byYear, totalPages: r.total_pages, total: r.total_results, results: r.results as (TMDBSearchMovie | TMDBSearchTV)[] })
      const inYear = async () => answer(await ask(dated!.words, page, dated!.year), true)
      if (byYear) return inYear()
      const words = answer(await ask(q, page), false)
      if (page > 1 || !dated || words.results.some(r => ('title' in r ? r.title : r.name).includes(String(dated.year)))) return words
      const found = await inYear()
      return found.results.length > 0 ? found : words
    },
    initialPageParam: { page: 1, byYear: false },
    getNextPageParam: last => (last.page < Math.min(last.totalPages, 25) ? { page: last.page + 1, byYear: last.byYear } : undefined),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: STALE.short,
  })
}

/** How many titles TMDB found for these words, when that is known already: never a read of its own. */
export function useKnownSearchTotal(pick: TypePick, query: string): number | null {
  const qc = useQueryClient()
  const known = typesOf(pick).map(type => qc.getQueryData<InfiniteData<{ total: number }>>(key('search', type, query.trim()))?.pages[0]?.total)
  return known.reduce<number | null>((sum, n) => (sum == null || n == null ? null : sum + n), 0)
}

// Discovery lists are cached for a day — refreshed only by an explicit tap.
export function useTrendingMovies(window: 'day' | 'week', enabled = true) {
  return useQuery({
    enabled,
    queryKey: key('trending', 'movie', window),
    queryFn:  () => getTrendingMovies(window).then(r => r.results),
    staleTime: STALE.day,
  })
}

export function useTrendingTV(window: 'day' | 'week', enabled = true) {
  return useQuery({
    enabled,
    queryKey: key('trending', 'tv', window),
    queryFn:  () => getTrendingTV(window).then(r => r.results),
    staleTime: STALE.day,
  })
}

export function usePopularMovies(enabled = true) {
  return useQuery({
    enabled,
    queryKey: key('popular', 'movie'),
    queryFn:  () => getPopularMovies().then(r => r.results),
    staleTime: STALE.day,
  })
}

export function usePopularTV(enabled = true) {
  return useQuery({
    enabled,
    queryKey: key('popular', 'tv'),
    queryFn:  () => getPopularTV().then(r => r.results),
    staleTime: STALE.day,
  })
}

export function useMovieFull(tmdbId: number | null) {
  return useQuery({
    queryKey: key('full', 'movie', tmdbId),
    queryFn:  () => getMovieFull(tmdbId!),
    enabled:  tmdbId !== null,
    staleTime: STALE.hour,
  })
}

export function useTVFull(tmdbId: number | null) {
  return useQuery({
    queryKey: key('full', 'tv', tmdbId),
    queryFn:  () => getTVFull(tmdbId!),
    enabled:  tmdbId !== null,
    staleTime: STALE.hour,
  })
}

export function useSeasonDetails(tvId: number | null, season: number | null) {
  return useQuery({
    queryKey: key('season', tvId, season),
    queryFn:  () => getSeasonDetails(tvId!, season!),
    enabled:  tvId !== null && season !== null && season > 0,
    staleTime: STALE.hour,
  })
}

export function useSimilarMovies(tmdbId: number | null) {
  return useQuery({
    queryKey: key('similar', 'movie', tmdbId),
    queryFn:  () => getSimilarMovies(tmdbId!).then(r => r.results.slice(0, 12)),
    enabled:  tmdbId !== null,
    staleTime: STALE.day,
  })
}

export function useSimilarTV(tmdbId: number | null) {
  return useQuery({
    queryKey: key('similar', 'tv', tmdbId),
    queryFn:  () => getSimilarTV(tmdbId!).then(r => r.results.slice(0, 12)),
    enabled:  tmdbId !== null,
    staleTime: STALE.day,
  })
}

export function useCollection(collectionId: number | null) {
  return useQuery({
    queryKey: key('collection', collectionId),
    queryFn:  () => getCollection(collectionId!),
    enabled:  collectionId !== null,
    staleTime: STALE.day,
  })
}

/** Poster + title for a tile when only the TMDB id is known (list items not in the library). */
export function useTmdbBasic(type: 'movie' | 'tv', tmdbId: number | null, enabled = true) {
  return useQuery({
    queryKey: key('basic', type, tmdbId),
    queryFn:  () => getBasic(type, tmdbId!),
    enabled:  enabled && tmdbId !== null,
    staleTime: STALE.day,
  })
}

/** Several titles' basics at once (same cache as useTmdbBasic), by TMDB id. */
export function useTmdbBasics(type: 'movie' | 'tv', tmdbIds: readonly number[], enabled = true) {
  return useQueries({
    queries: tmdbIds.map(id => ({
      queryKey: key('basic', type, id),
      queryFn: () => getBasic(type, id),
      enabled,
      staleTime: STALE.day,
    })),
    combine: results => ({
      byId: new Map(results.flatMap((r, i) => (r.data ? [[tmdbIds[i], r.data] as const] : []))),
      loading: results.some(r => r.isLoading),
      failed: new Set(results.flatMap((r, i) => (r.isError ? [tmdbIds[i]] : []))),
    }),
  })
}

/** Every listed season's details at once (same cache as useSeasonDetails). */
export function useAllSeasons(tvId: number, seasons: number[], enabled = true) {
  return useQueries({
    queries: seasons.map(season => ({
      queryKey: key('season', tvId, season),
      queryFn: () => getSeasonDetails(tvId, season),
      enabled,
      staleTime: STALE.hour,
    })),
    combine: results => ({
      seasons: results.flatMap(r => (r.data ? [r.data] : [])),
      loading: results.some(r => r.isLoading),
      failed: results.some(r => r.isError),
    }),
  })
}

/** A season's episodes through the same cache as useSeasonDetails (for a one-off read). */
export function fetchSeasonCached(qc: import('@tanstack/react-query').QueryClient, tvId: number, season: number) {
  return qc.fetchQuery(seasonQuery(tvId, season))
}

/** Air dates (yyyy-MM-dd) of the given episodes, keyed `SxE`; seasons are read once each. */
export async function episodeAirDates(qc: import('@tanstack/react-query').QueryClient, tvId: number, refs: { season: number; episode: number }[]) {
  const out = new Map<string, string | null>()
  const seasons = [...new Set(refs.map(r => r.season))]
  const details = await Promise.all(seasons.map(s => fetchSeasonCached(qc, tvId, s).catch(() => null)))
  details.forEach(d => { for (const e of d?.episodes ?? []) out.set(`${d!.season_number}x${e.episode_number}`, e.air_date ?? null) })
  return out
}

export function useWatchProviders(type: 'movie' | 'tv', enabled = true) {
  return useQuery({
    queryKey: key('providers', type, 'NO'),
    queryFn:  () => getWatchProviders(type).then(r => [...r.results].sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))),
    enabled,
    staleTime: STALE.day,
  })
}

export function useShortTitles(type: 'movie' | 'tv', maxMin: number, sort: 'popularity.desc' | 'vote_count.desc', enabled = true) {
  return useQuery({
    queryKey: key('short', type, maxMin, sort),
    queryFn:  () => discoverShort(type, maxMin, sort).then(r => r.results),
    enabled:  enabled && maxMin > 0,
    staleTime: STALE.day,
  })
}
