import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk, STALE } from '../../../shared/query'
import { scheduleTraktSync } from '../trakt/traktAutoSync'
import {
  fetchUserTVEntries,
  upsertTVSeries,
  addTVEntry,
  updateTVEntry,
} from '../api/tvApi'
import type { UserTVEntry, TMDBTVSeries } from '../types'
import { showEntryChange } from './showEntryChange'

export const userTvQuery = () => queryOptions({
  queryKey: qk.media.userTv(),
  queryFn:  fetchUserTVEntries,
  staleTime: STALE.default,
})

export function useTVSeries() {
  return useQuery(userTvQuery())
}

/** The user's library entry for one TMDB series (a projection of the list). */
export function useTVEntryByTmdb(tmdbId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.media.userTv(),
    queryFn:  fetchUserTVEntries,
    staleTime: STALE.default,
    enabled:  enabled && tmdbId != null,
    select:   (list: UserTVEntry[]) => list.find(e => e.tv_series.tmdb_id === tmdbId) ?? null,
  })
}

// Callers pass their own success copy (withProgress) — see useMovies.ts.
export function useAddTV() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'add_tv',
    silent: 'callers report the result (the same hook adds, rates, notes and completes)',
    mutationFn: async ({
      tmdb,
      status,
      priority,
      dates,
    }: {
      tmdb: TMDBTVSeries
      status: UserTVEntry['status']
      priority?: UserTVEntry['priority']
      dates?: Partial<Pick<UserTVEntry, 'started_at' | 'finished_at'>>
    }) => {
      const series = await upsertTVSeries(tmdb)
      return addTVEntry(series.id, status, priority, dates)
    },
    invalidates: ['media'],
    // The title reads "in library" from these lists: until they have it, a
    // second tap would add it again (and hit the unique key).
    refresh: 'wait',
    onSuccess: () => scheduleTraktSync(qc),
  })
}

export function useUpdateTV() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'update_tv',
    silent: 'callers report the result (the same hook adds, rates, notes and completes)',
    mutationFn: ({ id, patch }: { id: string; patch: Parameters<typeof updateTVEntry>[1] }) =>
      updateTVEntry(id, patch),
    instant: { root: qk.media.userTv(), patch: showEntryChange(qk.media.userTv()) },
    // One at a time: of two quick ratings the last tap is the one stored.
    scope: { id: 'update_tv' },
    invalidates: ['media'],
    onSuccess: () => scheduleTraktSync(qc),
  })
}

/**
 * Removes a title from the library with Undo (its watched episodes and their
 * watches go with it). The Trakt outbox sends the removal; Undo puts the same
 * rows back and the outbox sends them again (each watch at its own date,
 * migration 149; the Trakt note is made anew, so the old link is cleared).
 */
export function useDeleteTV() {
  const qc = useQueryClient()
  return useRowsDelete({
    table: 'user_tv_entries', action: 'delete_tv', invalidates: ['media'], cache: qk.media.tv,
    overrides: () => ({ user_tv_entries: { trakt_note_id: null, trakt_note_text: null } }),
    afterDelete: () => scheduleTraktSync(qc),
    afterRestore: () => { scheduleTraktSync(qc) },
  })
}
