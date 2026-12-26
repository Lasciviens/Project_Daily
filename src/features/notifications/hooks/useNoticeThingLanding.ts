import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { isNoticeUuid } from '../noticeUuid'

/**
 * A notice about one thing leads to its page with the thing's id (254: `/shop?view=owned&item=<uuid>`, `/dates?date=<uuid>`,
 * `/settings?tab=subscriptions&sub=<uuid>`): the page opens that thing's popup, which loads it by id, and the id leaves the
 * address, so a reload or Back opens nothing again. The id is checked as a uuid. It waits while the address still carries
 * the notice's own id: the shell's useNoticeLanding takes that out first, so the two never write the address over each other.
 */
export function useNoticeThingLanding(param: 'item' | 'date' | 'sub', open: (id: string) => void) {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const handled = useRef<string | null>(null)
  const opener = useRef(open)
  useEffect(() => { opener.current = open })
  useEffect(() => {
    const q = new URLSearchParams(search)
    if (!q.has(param)) { handled.current = null; return }
    if (q.has('notice') || q.has('notices')) return
    const id = q.get(param)
    q.delete(param)
    const rest = q.toString()
    navigate({ pathname, search: rest ? `?${rest}` : '' }, { replace: true })
    // Once per address (an effect run twice in development opens one popup).
    if (isNoticeUuid(id) && handled.current !== search) opener.current(id.toLowerCase())
    handled.current = search
  }, [param, pathname, search, navigate])
}
