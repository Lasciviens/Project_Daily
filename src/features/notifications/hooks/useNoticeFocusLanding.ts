import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { fetchNotices, type Notice } from '../api/notificationsApi'
import { useNoticeFocus } from '../noticeFocus'
import { isMediaNotice } from '../noticeMedia'
import { useActOnNotice } from './useNotifications'
import { unanswered } from '../../../shared/query/unanswered'

/**
 * The notice a push landed on in the center (useNoticeLanding put its id in useNoticeFocus; 21.12.2026). Read by its
 * id — read or not, as only the account's own rows answer —, so the center can open its row even when it is not on
 * the loaded page or was already archived elsewhere. A film or TV notice is the one the page keeps open (`focused`);
 * any other kind is read and acted on at once, as the landing did before, and let go. An id that names no notice of
 * the account is let go. Only the center's page asks (`enabled`).
 */
export function useNoticeFocusLanding(enabled: boolean): { focusId: string | null; focused: Notice | null } {
  const id = useNoticeFocus(s => s.id)
  const clear = useNoticeFocus(s => s.clear)
  const { mutate } = useActOnNotice()
  const q = useQuery({
    queryKey: qk.notifications.one(id ?? ''),
    queryFn: async () => (await fetchNotices({ limit: 1, tab: 'any', ids: [id ?? ''] }))[0] ?? null,
    staleTime: STALE.short,
    enabled: enabled && !!id,
  })
  const answered = enabled && !!id && q.isSuccess && !q.isFetching && !unanswered(q)
  const notice = answered ? q.data : undefined
  useEffect(() => {
    if (!id || notice === undefined) return
    if (notice === null) { clear(id); return }
    if (!isMediaNotice(notice.kind)) { mutate(notice.id); clear(id) }
  }, [id, notice, mutate, clear])
  const focused = q.data && q.data.id === id && isMediaNotice(q.data.kind) ? q.data : null
  return { focusId: enabled ? id : null, focused: enabled ? focused : null }
}
