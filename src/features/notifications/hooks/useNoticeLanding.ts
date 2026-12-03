import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { noticeIdsFromSearch } from '../noticeLanding'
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
