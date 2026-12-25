import { useMemo, useRef } from 'react'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useAsked } from '../../../shared/hooks/useAsked'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { removeRowsFromCache } from '../../../shared/query/cachePatch'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { deleteRows } from '../../../shared/utils/deletedRows'
import { useTitleStates } from '../hooks/useTitleStates'
import type { BookmarkFilm } from './bookmarkRules'
import { addBookmark, fetchBookmarks, type MediaBookmark } from './bookmarksApi'

/** Every bookmarked film, newest first — one read shared by every toggle and the Bookmarked list. */
export const bookmarksQuery = () => queryOptions({ queryKey: qk.mediaBookmarks.list(), queryFn: fetchBookmarks, staleTime: STALE.default })

export function useBookmarks() {
  return useQuery(bookmarksQuery())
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

/** The Norwegian cinema dates the daily check stored for these films (media_title_state). */
export const useBookmarkStates = (tmdbIds: readonly number[], enabled = true) => useTitleStates('movie', tmdbIds, enabled)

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

/**
 * One film's bookmark, on and off (BookmarkToggle): the tap shows at once, a failed save goes back. Quick taps go out in
 * turn — taking it off needs the row the first tap's answer made.
 */
export function useToggleBookmark(film: Pick<BookmarkFilm, 'tmdbId' | 'title' | 'posterPath'>) {
  const qc = useQueryClient()
  const { index, ready } = useBookmarkIndex()
  const stored = index.has(film.tmdbId)
  const asked = useAsked(stored)
  const add = useAddBookmark()
  const remove = useRemoveBookmark()
  const last = useRef<Promise<unknown>>(Promise.resolve())

  async function takeOff() {
    const row = qc.getQueryData<MediaBookmark[]>(qk.mediaBookmarks.list())?.find(b => b.tmdb_id === film.tmdbId)
    if (row && await remove.run([row.id], { ask: false, title: 'Remove this bookmark?', done: 'Bookmark removed' }) === 'failed') throw new Error('still bookmarked')
  }
  const toggle = () => {
    const on = !asked.shown
    const write = last.current.then<unknown>(() => (on ? add.mutateAsync(film) : takeOff()))
    last.current = write.catch(() => undefined)
    asked.ask(on, write)
  }
  return { stored, on: asked.shown, ready, toggle }
}
