import { useMemo } from 'react'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { fetchAllGames, fetchGameStats, fetchLastPlayed, fetchLibraryGames, fetchPlayQueue } from '../api/gameReadsApi'
import { qk } from '../../../shared/query'
import type { Game, GameLibrary } from '../types'

// The library's reads that more than the Games page uses: its lists (the plan popup's game search reads them
// too) and the small reads other pages show — Home's Games widget (totals, queue), Daily's card (queue, the game
// played last) and the Diary's day. Apart from useGames.ts on purpose: those pages' first download then holds
// these reads, not the Games page's writes and their hooks.

const GAMES_QK = ['games', 'all']
export const QUEUE_QK = ['games', 'queue']
export const STATS_QK = ['games', 'stats']

/** How long the big library reads count as fresh. One-row edits patch the
 *  cache directly, so the lists only need a full read for changes made
 *  elsewhere (an ES-DE push, a scrape) — the page's "Refresh library". */
export const LIBRARY_STALE_MS = 10 * 60_000

export function useGameStats(enabled = true) {
  return useQuery({ queryKey: STATS_QK, queryFn: fetchGameStats, staleTime: 60_000, enabled })
}

/** The game played last up to `day` (one row). Shared options: the Diary reads the day before ahead with them. */
export const lastPlayedQuery = (day: string) => queryOptions({
  queryKey: qk.games.lastPlayed(day),
  queryFn: () => fetchLastPlayed(day),
  staleTime: LIBRARY_STALE_MS,
})

export function useLastPlayed(day: string) {
  return useQuery(lastPlayedQuery(day))
}

export function usePlayQueue(enabled = true) {
  return useQuery({ queryKey: QUEUE_QK, queryFn: fetchPlayQueue, staleTime: 30_000, enabled })
}

/** The retro library. The list it brought last (in memory, or the device's kept copy) says how many pages go out at once. */
export const allGamesQuery = () => queryOptions({
  queryKey: GAMES_QK,
  queryFn: ({ client }) => fetchAllGames(client.getQueryData<Game[]>(GAMES_QK)),
  staleTime: LIBRARY_STALE_MS,
})

export function useAllGames(enabled = true) {
  return useQuery({ ...allGamesQuery(), enabled })
}

const NO_GAMES: Game[] = Object.freeze([]) as unknown as Game[]

/**
 * The library row behind a provider game, if it has been imported.
 *
 * Keyed on `external_ref` — the Steam appid or the PSN store SKU — which is
 * what `importProviderGames` writes. A game that has not been imported simply
 * has no row, and the modal says so rather than inventing one.
 */
/** Every imported row of one provider library, keyed by the provider's own id.
 *
 *  Shares ONE query key with `useLibraryEntry`, so a tab that needs the whole
 *  map and a modal that needs a single row cost one request between them. This
 *  is also what lets the grid render from OUR table while the provider's API
 *  is still being reached. */
export const libraryGamesQuery = (library: GameLibrary) => queryOptions({
  queryKey: ['games', 'library', library],
  queryFn: ({ client }) => fetchLibraryGames(library, client.getQueryData<Game[]>(['games', 'library', library])),
  staleTime: LIBRARY_STALE_MS,
})

export function useLibraryGames(library: GameLibrary, enabled = true) {
  const q = useQuery({ ...libraryGamesQuery(library), enabled })
  const byRef = useMemo(() => {
    const m = new Map<string, Game>()
    for (const g of q.data ?? []) if (g.external_ref) m.set(g.external_ref, g)
    return m
  }, [q.data])
  return {
    // The SAME empty array on every render while there is no data: a fresh
    // `[]` each time broke every memo downstream for as long as the request
    // was pending or had failed.
    games: q.data ?? NO_GAMES,
    byRef,
    isLoading: q.isLoading,
    isError: q.isError,
    error: q.error,
    refetch: q.refetch,
  }
}

export function useLibraryEntry(library: GameLibrary, externalRef: string | null | undefined) {
  const q = useQuery(libraryGamesQuery(library))
  const entry = externalRef ? (q.data ?? []).find(g => g.external_ref === externalRef) ?? null : null
  return { entry, isLoading: q.isLoading }
}
