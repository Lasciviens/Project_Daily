import { useEffect, useRef } from 'react'
import { focusManager, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { NOT_THE_PAGE } from '../../../shared/query/readTrouble'
import type { NoticeGroup } from '../notificationKinds'

// What the bell needs at every start, and no more: the words, routes and lists of the notifications (about 40 kB) load with
// the first count, after the page is drawn. The center's hooks are useNotifications.ts.

/** The unread count: the bell's (every kind), or the center's Unread tab (of the type the filter shows). Read again
 *  every 5 minutes and when the app comes back to the front. */
export function useUnreadNotices(group: NoticeGroup | 'all' = 'all') {
  return useQuery({
    queryKey: qk.notifications.unread(group),
    queryFn: async () => {
      const [{ fetchUnreadCount }, { kindsOfGroup }] = await Promise.all([import('../api/notificationsApi'), import('../notificationKinds')])
      return fetchUnreadCount(group === 'all' ? undefined : kindsOfGroup(group))
    },
    meta: NOT_THE_PAGE,
    staleTime: STALE.short,
    refetchInterval: 5 * 60_000,
  })
}

/** The center's lists follow the bell's count (09.12.2026: the badge counted notices the list did not show yet): when
 *  the count changes — a notice came, or one was read elsewhere —, every cached list is refreshed (the shown one now,
 *  the others when next shown), and again when the app comes back to the front. A refresh already running is not
 *  started over. Called by the bell, which the shell always shows. */
export function useFeedFollowsUnread(count: number | undefined) {
  const qc = useQueryClient()
  const last = useRef(count)
  useEffect(() => {
    if (count === undefined) return
    // The owner's own tap, counted before it is stored (useNoticeMoves): read now, the lists would still hold the
    // notice; its write reads them once it has landed.
    if (qc.isMutating({ predicate: m => String(m.options.mutationKey).startsWith('notice_') })) last.current = count
    if (last.current !== undefined && last.current !== count) refreshLists(qc)
    last.current = count
  }, [count, qc])
  // Also when the app comes back to the front (a push tapped, another app left): a notice that came while one was read
  // elsewhere leaves the count as it was, and the list must show it all the same (review, 14.12.2026).
  useEffect(() => focusManager.subscribe(focused => {
    if (focused) refreshLists(qc)
  }), [qc])
}

/** Every cached list of the center and its types' counts (the page's headings follow the lists they head). */
function refreshLists(qc: QueryClient) {
  for (const queryKey of [qk.notifications.feeds(), qk.notifications.groupCounts()]) void qc.invalidateQueries({ queryKey }, { cancelRefetch: false })
}
