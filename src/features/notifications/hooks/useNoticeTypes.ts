import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { notifyManager, useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { fetchNoticeGroupCounts, type NoticeTab } from '../api/notificationsApi'
import { noticeFeedOptions, type NoticeFeedOf } from './useNotifications'

// The Notifications page by type (owner, 21.12.2026: "I need you to categorize my notifications"): each type's count and
// its first page. Apart from useNotifications.ts, which the shell carries for the bell.

/** One page of a type on the Notifications page (its own More loads the next). */
export const GROUP_PAGE_SIZE = 10

/** How many notices each type holds in a tab: the page's type headings (21.12.2026). Read again with the lists. */
export function useNoticeGroupCounts(tab: NoticeTab, enabled: boolean) {
  return useQuery({
    queryKey: qk.notifications.groupCounts(tab),
    queryFn: () => fetchNoticeGroupCounts(tab),
    staleTime: STALE.short,
    enabled,
  })
}

/** The page's open types read their first pages together (started here, before their lists show), and whether every
 *  one has answered — or failed: the page shows its types at once, so one type's rows never push the next type down as
 *  they land (THEME §5, "one order across reads waits for its own"). */
export function useNoticeFeedsAnswered(feeds: readonly NoticeFeedOf[], enabled: boolean): boolean {
  const qc = useQueryClient()
  const latest = useRef(feeds)
  useEffect(() => { latest.current = feeds })
  const which = feeds.map(f => `${f.tab}:${f.group}:${f.pageSize}`).join(',')
  useEffect(() => {
    if (enabled) for (const f of latest.current) void qc.prefetchInfiniteQuery(noticeFeedOptions(f))
  }, [qc, which, enabled])
  // Batched as TanStack's own hooks do: the cache tells its listeners while a type's list is being drawn (its observer
  // added), and this page must not be updated in the middle of that.
  const subscribe = useCallback((changed: () => void) => qc.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [qc])
  const answered = () => feeds.every(f => (qc.getQueryState(noticeFeedOptions(f).queryKey)?.status ?? 'pending') !== 'pending')
  return useSyncExternalStore(subscribe, answered, answered)
}
