import { useEffect, useLayoutEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { whenHistorySettled } from '../../../shared/hooks/useHistoryDismiss'
import { useTestGameStore } from './testGameStore'
import { ALL_PLATFORMS, placeFromUrl, urlFromPlace, type TgPlace } from './tgPlaces'

/** The query of the address as it is right now (HashRouter: after the `?` in the hash). */
function liveQuery(): URLSearchParams {
  const hash = window.location.hash
  const at = hash.indexOf('?')
  return new URLSearchParams(at === -1 ? '' : hash.slice(at + 1))
}
const placeOf = (q: URLSearchParams) => placeFromUrl(q.get('section'), q.get('platform'), q.get('status'))
const WHOLE_LIBRARY: TgPlace = { section: 'library', platform: ALL_PLATFORMS, statuses: [] }

/**
 * Keeps the open screen, and the Library's platform and statuses, in the
 * address (`?section=&platform=&status=`, the way Media does): a link can open
 * the Queue or the Wishlist directly, a reload lands on the same list, and
 * Back returns to the screen before. The page store stays the source of truth
 * every control writes to; this mirrors it both ways.
 *
 * - Address → store, whenever the address changes (a link, Back/Forward).
 *   Arriving on a plain /games names nothing, so the page opens where it was
 *   last; a plain /games later (Back to it, Games pressed again) is the whole
 *   Library. Old names (`section=wishlist`, `=analytics` …) open what
 *   replaced them, and the address is rewritten to the new name.
 * - Store → address, whenever any of them changes: another screen is a step
 *   of its own (Back returns from it), a filter replaces the step it is on.
 * - The write waits until the history is back on the page's own entry
 *   (whenHistorySettled). A pick that also closes a popup (a Stats drill,
 *   Scrape from a detail) used to replace the popup's throwaway entry; the
 *   popup's own Back then landed on the old address, which stayed stale — or,
 *   when the Back was slow, was applied and undid the pick. The address is
 *   read live when the write runs, not from the render it was queued in.
 */
export function useTgUrlSync(): void {
  const [params, setParams] = useSearchParams()
  const section = useTestGameStore(s => s.section)
  const platform = useTestGameStore(s => s.platform)
  const statuses = useTestGameStore(s => s.statuses)
  const applied = useRef<string | null>(null)
  const arrived = useRef(false)
  const pending = useRef<(() => void) | null>(null)

  const query = params.toString()
  useLayoutEffect(() => {
    if (applied.current === query) return
    const arriving = applied.current === null
    applied.current = query
    const want = placeOf(params) ?? (arriving ? null : WHOLE_LIBRARY)
    if (want) useTestGameStore.getState().applyPlace(want)
  }, [query]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    pending.current?.()
    pending.current = whenHistorySettled(() => {
      pending.current = null
      if (!/^#\/games(\?|$)/.test(window.location.hash)) return
      const next = liveQuery()
      const from = (placeOf(next) ?? WHOLE_LIBRARY).section
      const s = useTestGameStore.getState()
      const want = urlFromPlace(s)
      const step = arrived.current && from !== s.section
      arrived.current = true
      const parts = Object.entries(want)
      if (parts.every(([k, v]) => next.get(k) === v)) return
      for (const [k, v] of parts) if (v) next.set(k, v); else next.delete(k)
      // Its own write: nothing to apply when it comes back round.
      applied.current = next.toString()
      setParams(next, { replace: !step })
    })
  }, [section, platform, statuses, params, setParams])

  // Leaving the page drops a write still waiting for a popup's Back.
  useEffect(() => () => pending.current?.(), [])
}
