import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useEntityModal } from '../../../shared/modals'
import { noticeIdFromSearch, noticeTitleFromSearch } from '../noticeLanding'
import { useNoticeFocus } from '../noticeFocus'
import { useActOnNotice } from './useNotifications'

/** Tapping a single notice's push reads that notice and marks it acted on, as opening its row does (the one hook,
 *  useActOnNotice). A combined push, the morning push and the digest carry no ids, and an older push's `notices=` list
 *  reads nothing (owner, 09.12.2026: "when I open the notification centre it does not show unseen ones.. Some how they
 *  disappears." — the lead's diagnosis: a tapped push archived notices never seen). The ids leave the address either way,
 *  so a reload or Back reads nothing again. Called once by the shell (useAppBootstrap).
 *  A push that lands in the center itself (/notifications?notice=<id>: a film or TV notice, 21.12.2026) hands its id to
 *  the center instead (useNoticeFocus): the center opens that row, as tapping it there does, and the row is read once it
 *  closes (useNoticeFocusLanding; any other kind is read there at once, as here). */
export function useNoticeLanding() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { mutate } = useActOnNotice()
  const focus = useNoticeFocus(s => s.focus)
  useEffect(() => {
    const q = new URLSearchParams(search)
    if (!q.has('notice') && !q.has('notices')) return
    const id = noticeIdFromSearch(q)
    q.delete('notice')
    q.delete('notices')
    const rest = q.toString()
    navigate({ pathname, search: rest ? `?${rest}` : '' }, { replace: true })
    if (id && pathname === '/notifications') focus(id)
    else if (id) mutate(id)
  }, [pathname, search, navigate, mutate, focus])
}

/** THE opener of a notice's film or show: its media popup by TMDB id. A row in the notification center and a push's
 *  address (useNoticeTitleLanding) both open through this. */
export function useOpenNoticeTitle() {
  const modal = useEntityModal()
  return useCallback((t: { tmdbId: number; mediaType: 'movie' | 'tv' }) => modal.open({ kind: 'media', tmdbId: t.tmdbId, mediaType: t.mediaType }), [modal])
}

/** A push about a film or show sent before 21.12.2026 lands on `/media?tmdb=<id>&type=<movie|tv>` (218; one sent since
 *  lands in the center, on its row): the Media page opens the title's popup
 *  (the values checked by noticeTitleFromSearch), then takes them out of the address so a reload or Back opens nothing
 *  again. It waits while the address still carries notice ids: the shell's useNoticeLanding takes those out first, so the
 *  two never write the address over each other. */
export function useNoticeTitleLanding() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const open = useOpenNoticeTitle()
  const handled = useRef<string | null>(null)
  useEffect(() => {
    const q = new URLSearchParams(search)
    if ((!q.has('tmdb') && !q.has('type')) || q.has('notice') || q.has('notices')) return
    const title = noticeTitleFromSearch(q)
    q.delete('tmdb')
    q.delete('type')
    const rest = q.toString()
    navigate({ pathname, search: rest ? `?${rest}` : '' }, { replace: true })
    // Once per address (an effect run twice in development opens one popup).
    if (title && handled.current !== search) open(title)
    handled.current = search
  }, [pathname, search, navigate, open])
}
