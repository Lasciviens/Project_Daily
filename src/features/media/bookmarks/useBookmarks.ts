import { useMemo } from 'react'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { removeRowsFromCache } from '../../../shared/query/cachePatch'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { deleteRows } from '../../../shared/utils/deletedRows'
import { addBookmark, fetchBookmarkStates, fetchBookmarks, type MediaBookmark } from './bookmarksApi'

/** Every bookmarked film, newest first — one read shared by every toggle and the Bookmarked list. */
export function useBookmarks() {
  return useQuery({ queryKey: qk.mediaBookmarks.list(), queryFn: fetchBookmarks, staleTime: STALE.default })
}

/** Whether the Media page shows the Bookmarked card: while something is bookmarked or the read failed; while it loads, as last time. */
export function useBookmarkedCardShown() {
  const q = useBookmarks()
  const some = useRememberedFlag('media:bookmarks', (q.data?.length ?? 0) > 0, !q.isLoading && !q.isError)
  return some || q.isError
}

/** The bookmark row per TMDB film id. */
export function useBookmarkIndex() {
  const q = useBookmarks()
  const index = useMemo(() => new Map((q.data ?? []).map(b => [b.tmdb_id, b])), [q.data])
  return { index, ready: !q.isLoading && !q.isError }
}

/** The Norwegian cinema dates the daily check stored for these films. */
export function useBookmarkStates(tmdbIds: readonly number[], enabled = true) {
  return useQuery({
    queryKey: qk.mediaBookmarks.states(tmdbIds),
    queryFn: () => fetchBookmarkStates(tmdbIds),
    enabled: enabled && tmdbIds.length > 0,
    staleTime: STALE.default,
  })
}

const putInList = (row: MediaBookmark) => (old: MediaBookmark[] | undefined) =>
  old ? [row, ...old.filter(b => b.tmdb_id !== row.tmdb_id)] : old

/** Bookmark a film: "Bookmarked · Undo"; Undo takes the new row away again. */
export function useAddBookmark() {
  const qc = useQueryClient()
  const takeBack = useMutationWithFeedback({
    action: 'media_bookmark_undo',
    successMessage: 'Not bookmarked',
    mutationFn: (id: string) => deleteRows('media_bookmarks', [id]),
    onSuccess: (_r, id) => removeRowsFromCache(qc, qk.mediaBookmarks.all, new Set([id])),
    invalidates: [qk.mediaBookmarks.all],
  })
  return useMutationWithFeedback({
    action: 'media_bookmark_add',
    silent: 'onSuccess says "Bookmarked · Undo"',
    mutationFn: addBookmark,
    onSuccess: row => {
      qc.setQueryData(qk.mediaBookmarks.list(), putInList(row))
      toast.undo('Bookmarked', () => takeBack.mutate(row.id))
    },
    invalidates: [qk.mediaBookmarks.all],
  })
}

/** Remove bookmarks through the shared delete: "Bookmark removed · Undo" puts the same row back. */
export function useRemoveBookmark() {
  return useRowsDelete({ table: 'media_bookmarks', action: 'media_bookmark_remove', invalidates: [qk.mediaBookmarks.all], cache: qk.mediaBookmarks.all })
}
