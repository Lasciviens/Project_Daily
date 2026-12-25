import type { QueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { confirmDelete } from '../../../shared/modals'
import { qk } from '../../../shared/query/keys'
import { addToTraktList, removeFromTraktList, type ListItemRef, type TraktList, type TraktListItem } from './traktApi'

// Titles into a Trakt list and out of it. Apart from the reads (useTraktExtras), which Home downloads too.

/** Every change of a list's titles goes out one at a time (`+ Queue` too), so the last tap is what Trakt keeps. */
export const LIST_CHANGES = { id: 'trakt_list_items' }

/**
 * A list as it will be, on the tap: titles out of it, or one in at its end, where Trakt puts it (its own row, with its id
 * and cover, comes with the next read). Without a `title` to show, what comes in waits for that read.
 */
export function showListChange(qc: QueryClient, listId: number, items: readonly ListItemRef[], change: { remove?: boolean; title?: string }): void {
  const rows = qc.getQueryData<TraktListItem[]>(qk.trakt.listItems(listId))
  if (!rows) return
  const same = (a: ListItemRef, b: TraktListItem) => a.type === b.type && a.tmdb === b.tmdb
  const title = change.title
  const next = change.remove ? rows.filter(r => !items.some(i => same(i, r)))
    : title === undefined ? rows
    : [...rows, ...items.filter(i => !rows.some(r => same(i, r)))
      .map(i => ({ ...i, listItemId: -i.tmdb, rank: null, title, year: null, listedAt: new Date().toISOString(), posterPath: null }))]
  qc.setQueryData(qk.trakt.listItems(listId), next)
  qc.setQueryData<TraktList[]>(qk.trakt.lists(), all => all?.map(l => (l.id === listId ? { ...l, itemCount: l.itemCount + next.length - rows.length } : l)))
}

/** Add to or remove from one list; refreshes that list and the counts. `quiet`: the caller reports it. */
export function useChangeTraktList() {
  return useMutationWithFeedback({
    action: 'trakt_list_change',
    mutationFn: async ({ listId, items, remove }: { listId: number; items: ListItemRef[]; title?: string; remove?: boolean; quiet?: boolean }) => {
      await (remove ? removeFromTraktList(listId, items) : addToTraktList(listId, items))
      return true
    },
    successMessage: (_r, v) => (v.quiet ? undefined : v.remove ? 'Removed from list' : 'Added to list'),
    instant: { root: qk.trakt.lists(), patch: (qc, v) => showListChange(qc, v.listId, v.items, v) },
    scope: LIST_CHANGES,
    // The lists' key holds each list's items too.
    invalidates: [qk.trakt.lists()],
  })
}

/**
 * Takes titles off a Trakt list: asks, removes, "Removed Dune · Undo". Undo
 * adds them again — at the end of the list (Trakt keeps no place for them).
 */
export function useRemoveFromTraktList() {
  const change = useChangeTraktList()
  return (listId: number, items: ListItemRef[], q: { title: string; done: string }) => confirmDelete({
    title: q.title,
    confirmLabel: 'Remove',
    remove: () => change.mutateAsync({ listId, items, remove: true, quiet: true }),
    restore: async () => { await change.mutateAsync({ listId, items, quiet: true }) },
    done: q.done,
    restored: 'Back on the list (at the end)',
  })
}
