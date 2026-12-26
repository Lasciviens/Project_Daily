import type { QueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { confirmDelete } from '../../../shared/modals'
import { qk } from '../../../shared/query/keys'
import { addAllToTraktList } from './listAdds'
import { QUEUE_NAME_TAKEN, isQueueName } from './traktQueue'
import { createTraktList, removeFromTraktList, type ListItemRef, type TraktList, type TraktListItem } from './traktApi'

// Titles into a Trakt list and out of it. Apart from the reads (useTraktExtras), which Home downloads too.

/** Every change of a list's titles goes out one at a time (`+ Queue` too), so the last tap is what Trakt keeps. */
export const LIST_CHANGES = { id: 'trakt_list_items' }

/** A title for a list, with the name to show it by until the list is read again. */
export type ListTitle = ListItemRef & { title?: string }

/**
 * A list as it will be, on the tap: titles out of it, or in at its end, where Trakt puts them (their own rows, with their ids
 * and covers, come with the next read). One without a `title` to show waits for that read.
 */
export function showListChange(qc: QueryClient, listId: number, items: readonly ListTitle[], change: { remove?: boolean }): void {
  const rows = qc.getQueryData<TraktListItem[]>(qk.trakt.listItems(listId))
  if (!rows) return
  const same = (a: ListItemRef, b: TraktListItem) => a.type === b.type && a.tmdb === b.tmdb
  const next = change.remove ? rows.filter(r => !items.some(i => same(i, r)))
    : [...rows, ...items.flatMap(({ type, tmdb, title }) => (title === undefined || rows.some(r => same({ type, tmdb }, r)) ? []
      : [{ type, tmdb, listItemId: -tmdb, rank: null, title, year: null, listedAt: new Date().toISOString(), posterPath: null }]))]
  qc.setQueryData(qk.trakt.listItems(listId), next)
  qc.setQueryData<TraktList[]>(qk.trakt.lists(), all => all?.map(l => (l.id === listId ? { ...l, itemCount: l.itemCount + next.length - rows.length } : l)))
}

/** Add to or remove from one list; refreshes that list and the counts. `quiet`: the caller reports it. */
export function useChangeTraktList() {
  return useMutationWithFeedback({
    action: 'trakt_list_change',
    // Answers how many of them Trakt doesn't know.
    mutationFn: async ({ listId, items, remove }: { listId: number; items: readonly ListTitle[]; remove?: boolean; quiet?: boolean }) =>
      (remove ? (await removeFromTraktList(listId, items.map(({ type, tmdb }) => ({ type, tmdb })))).notFound ?? 0 : addAllToTraktList(listId, items)),
    successMessage: (unknown, v) => (v.quiet ? undefined : v.items.length > 1 ? `${v.items.length - unknown} titles ${v.remove ? 'removed from' : 'added to'} the list${unknown > 0 && !v.remove ? ` · ${unknown} not on Trakt` : ''}`
      : `${v.items[0]?.title ?? 'Title'} ${v.remove ? 'removed from' : 'added to'} the list`),
    instant: { root: qk.trakt.lists(), patch: (qc, v) => showListChange(qc, v.listId, v.items, v) },
    scope: LIST_CHANGES,
    // The lists' key holds each list's items too.
    invalidates: [qk.trakt.lists()],
  })
}

/**
 * Takes titles off a Trakt list: asks, removes, "Dune removed from the list · Undo". Undo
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

/** A new list, with titles in it from the start when there are some. */
export function useCreateTraktList() {
  return useMutationWithFeedback({
    action: 'trakt_list_create',
    loadingMessage: 'Creating list…',
    successMessage: 'List added',
    mutationFn: ({ name, description, items }: { name: string; description?: string; items?: ListItemRef[] }) =>
      // The name "Queue" is the Queue's own (207): New list never makes or reuses it.
      isQueueName(name) ? Promise.reject(new Error(QUEUE_NAME_TAKEN)) : createTraktList(name, description).then(async list => {
        if (items?.length) await addAllToTraktList(list.id, items)
        return list
      }),
    invalidates: [qk.trakt.lists()],
  })
}
