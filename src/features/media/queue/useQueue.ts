import { useMemo } from 'react'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useOrderSave } from '../../../shared/hooks/useOrderSave'
import { qk } from '../../../shared/query/keys'
import { createTraktList, fetchTraktLists, removeFromTraktList, reorderTraktList, type ListItemRef, type TraktList, type TraktListItem } from '../trakt/traktApi'
import { addAllToTraktList } from '../trakt/listAdds'
import { LIST_CHANGES, showListChange } from '../trakt/useListChanges'
import { useTraktLists, useTraktListItems } from '../trakt/useTraktExtras'
import { QUEUE_NAME, findQueueList, sortQueue } from './queueModel'

/** The Queue list (if it exists yet) and its items in order. */
export function useQueue() {
  const lists = useTraktLists()
  const list = findQueueList(lists.data)
  const items = useTraktListItems(list?.id ?? null)
  const ordered = useMemo(() => sortQueue(items.data ?? []), [items.data])
  const position = (type: 'movie' | 'show', tmdb: number) => {
    const i = ordered.findIndex(x => x.type === type && x.tmdb === tmdb)
    return i < 0 ? null : i + 1
  }
  return { list, items: ordered, loading: lists.isLoading || (!!list && items.isLoading), position }
}

/** A title for the Queue, with the name its messages say. */
export interface QueueTitle extends ListItemRef { title: string }

/** Adds titles to the end of the Queue — creating the Trakt list the first time — or takes them out. */
export function useToggleQueue() {
  return useMutationWithFeedback({
    action: 'media_queue_toggle',
    mutationFn: async ({ items, remove }: { items: readonly QueueTitle[]; remove?: boolean }) => {
      const lists = await fetchTraktLists()
      let list = findQueueList(lists)
      if (remove) { if (list) await removeFromTraktList(list.id, items.map(({ type, tmdb }) => ({ type, tmdb }))); return list?.id ?? null }
      if (!list) list = await createTraktList(QUEUE_NAME, 'What to watch next, in order — kept by Lasci\'s Board.', { queue: true })
      await addAllToTraktList(list.id, items)
      return list.id
    },
    successMessage: (_r, { items, remove }) => {
      const what = items.length === 1 ? `“${items[0].title}”` : `${items.length} titles`
      return remove ? `${what} left the Queue` : `${what} ${items.length === 1 ? 'is' : 'are'} in the Queue`
    },
    // The first titles make the list: nothing to show it in before that.
    instant: {
      root: qk.trakt.lists(),
      patch: (qc, v) => {
        const list = findQueueList(qc.getQueryData<TraktList[]>(qk.trakt.lists()))
        if (list) showListChange(qc, list.id, v.items, v)
      },
    },
    scope: LIST_CHANGES,
    // The lists' key holds each list's items too.
    invalidates: [qk.trakt.lists()],
  })
}

/**
 * Saves a new order of the Queue on Trakt, through the shared `useOrderSave`
 * (shown at once; moves during a save wait and only the newest is sent; a
 * refused save puts back the last order Trakt took).
 */
export function useReorderQueue(listId: number | null) {
  const ranked = (order: TraktListItem[]) => order.map((i, n) => ({ ...i, rank: n + 1 }))
  return useOrderSave<TraktListItem[], TraktListItem[], Awaited<ReturnType<typeof reorderTraktList>>>({
    action: 'media_queue_reorder',
    queryKey: qk.trakt.listItems(listId ?? 0),
    show: (_d, order) => ranked(order),
    // A title added a moment ago has no Trakt id yet (showListChange): Trakt has it at the end.
    send: ordered => reorderTraktList(listId!, ordered.map(i => i.listItemId).filter(id => id > 0)),
    // Rows Trakt skipped are said as a warning (onSaved), never as a plain "saved".
    successMessage: r => (r.skipped.length ? undefined : 'Queue order saved'),
    onSaved: r => {
      if (r.skipped.length) toast.warning(`Queue order saved · Trakt skipped ${r.skipped.length} title${r.skipped.length === 1 ? '' : 's'}`)
    },
  })
}
