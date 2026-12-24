import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchConnectionWatch } from '../api/connectionWatchApi'
import { cardFromSearch } from '../connectionWatch'

/** When each watched connection last worked: one read for every card on Settings → Subscriptions. */
export function useConnectionWatch() {
  return useQuery({ queryKey: qk.connections.watch(), queryFn: fetchConnectionWatch, staleTime: STALE.live })
}

/** The card's own time moved (a Sync now went through, a disconnect): the database is asked again, so the line follows. */
export function useWatchFollows(known: string | null | undefined) {
  const qc = useQueryClient()
  const last = useRef(known)
  useEffect(() => {
    if (last.current === known) return
    last.current = known
    void qc.invalidateQueries({ queryKey: qk.connections.watch() })
  }, [known, qc])
}

/** How long the landed card is held in place while the cards above it load. */
const HOLD_MS = 3000

/**
 * A "went quiet" notice lands on its card (`card=<code>`, one of a fixed list): the card is brought to the top and held
 * there while the cards above it are still loading — until the owner touches the page, at most three seconds.
 */
export function useCardLanding() {
  const { search, key } = useLocation()
  const card = cardFromSearch(new URLSearchParams(search))
  useEffect(() => {
    const content = document.querySelector('[data-app-scroller]')?.firstElementChild
    if (!card || !content) return
    const show = () => document.querySelector(`[data-connection="${card}"]`)?.scrollIntoView({ block: 'start' })
    const grown = new ResizeObserver(show)
    const inputs = ['wheel', 'pointerdown', 'keydown'] as const
    const letGo = () => {
      grown.disconnect()
      clearTimeout(timer)
      for (const e of inputs) window.removeEventListener(e, letGo)
    }
    const timer = setTimeout(letGo, HOLD_MS)
    for (const e of inputs) window.addEventListener(e, letGo, { passive: true })
    grown.observe(content)
    show()
    return letGo
  }, [card, key])
}
