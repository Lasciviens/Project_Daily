import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useEntityModal } from '../../../shared/modals'
import { noticeIdsFromSearch, noticeTitleFromSearch } from '../noticeLanding'
import { useReadPushedNotices } from './useNotifications'

/** Opening a push reads the notices it delivered (217; owner-critic C6), then takes their ids out of the address so a
 *  reload or Back reads nothing again. Called once by the shell (useAppBootstrap). */
export function useNoticeLanding() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { mutate } = useReadPushedNotices()
  useEffect(() => {
    const q = new URLSearchParams(search)
    if (!q.has('notice') && !q.has('notices')) return
    const ids = noticeIdsFromSearch(q)
    q.delete('notice')
    q.delete('notices')
    const rest = q.toString()
    navigate({ pathname, search: rest ? `?${rest}` : '' }, { replace: true })
    if (ids.length) mutate(ids)
  }, [pathname, search, navigate, mutate])
}

/** THE opener of a notice's film or show: its media popup by TMDB id. A row in the notification center and a push's
 *  address (useNoticeTitleLanding) both open through this. */
export function useOpenNoticeTitle() {
  const modal = useEntityModal()
  return useCallback((t: { tmdbId: number; mediaType: 'movie' | 'tv' }) => modal.open({ kind: 'media', tmdbId: t.tmdbId, mediaType: t.mediaType }), [modal])
}

/** A push about a film or show lands on `/media?tmdb=<id>&type=<movie|tv>` (218): the Media page opens the title's popup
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
