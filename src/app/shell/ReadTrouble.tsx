import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw, TriangleAlert } from 'lucide-react'
import { useOnline } from '../../shared/hooks/useOnline'
import { askNow, renewalTrouble, watchRenewal } from '../../shared/net/renewal'
import { readsInTrouble } from '../../shared/query/readTrouble'
import { Button } from '../../shared/ui'
import { holdChrome } from '../store'

/** The cache speaks up for every answer; the screen's reads are gone through once for all that came together. */
const TOGETHER_MS = 150

/**
 * One line over the page while something of the owner's own data on it could not be read (readTrouble.ts): a card without
 * its data looks like one with nothing in it. It goes by itself once the reads are in. Its code comes right after the page.
 * The same line says when the sign-in can't be renewed (net/renewal.ts): what is read or saved waits for that. Without any
 * connection the offline banner speaks instead.
 */
export function ReadTrouble() {
  const qc = useQueryClient()
  const failed = useRef<ReadonlySet<string>>(new Set())
  const [there, setThere] = useState(false)
  const [asking, setAsking] = useState(false)
  const online = useOnline()
  const trouble = useSyncExternalStore(watchRenewal, renewalTrouble)
  const waits = trouble && online
  const [renewing, renewAgain] = useAskAgain()
  useCatchUp(trouble)
  const place = useRef<HTMLDivElement>(null)
  useKeepsPlace(place)

  useEffect(() => {
    const cache = qc.getQueryCache()
    let timer: number | undefined
    const look = () => {
      timer = undefined
      failed.current = readsInTrouble(cache.findAll({ type: 'active' }), failed.current)
      setThere(failed.current.size > 0)
    }
    const soon = () => { timer ??= window.setTimeout(look, TOGETHER_MS) }
    soon()
    const stop = cache.subscribe(soon)
    return () => { stop(); window.clearTimeout(timer) }
  }, [qc])

  const again = () => {
    setAsking(true)
    void qc.refetchQueries({ type: 'active', predicate: q => failed.current.has(q.queryHash) }).finally(() => setAsking(false))
  }
  return (
    // Always there, so a screen reader hears what comes into it.
    <div ref={place} role="status">
      {waits ? <Line says="The server can’t be reached." more="It tries again by itself." asking={renewing} onAgain={renewAgain} />
        : there && <Line says="Some data didn’t load." more="What looks empty may not be." asking={asking} onAgain={again} />}
    </div>
  )
}

function Line({ says, more, asking = false, onAgain }: { says: ReactNode; more: ReactNode; asking?: boolean; onAgain: () => void }) {
  return (
    <div className="px-4 pt-3 sm:px-6 lg:px-8">
      <div data-tone="warn" className="tone-soft flex w-fit max-w-full items-center gap-2.5 rounded-row py-1 pl-3 pr-1 text-body text-fg">
        <TriangleAlert aria-hidden className="tone-text h-4 w-4 shrink-0" />
        {/* One line on a phone: there the first sentence says it, a screen reader hears both. */}
        <span className="min-w-0"><b className="font-semibold">{says}</b><span className="max-sm:sr-only"> {more}</span></span>
        <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={asking} onClick={onAgain} className="shrink-0">Try again</Button>
      </div>
    </div>
  )
}

/** The line comes and goes above what is being read. Where the browser doesn't hold the page still by itself (an iPhone),
 *  the scroll moves along with the line's height. */
function useKeepsPlace(place: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const el = place.current, scroller = el?.closest('[data-app-scroller]')
    if (!el || !scroller || CSS.supports('overflow-anchor', 'auto')) return
    let height = el.offsetHeight
    const sizes = new ResizeObserver(() => {
      const by = el.offsetHeight - height
      height += by
      if (by === 0 || scroller.scrollTop <= 0) return
      holdChrome(by)
      scroller.scrollTop += by
    })
    sizes.observe(el)
    return () => sizes.disconnect()
  }, [place])
}

/** "Try again" for the sign-in's renewal: asks at once, and is busy for a moment, so the tap is seen also when nothing changes. */
function useAskAgain(): [asking: boolean, askAgain: () => void] {
  const [asking, setAsking] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const askAgain = () => {
    askNow()
    setAsking(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setAsking(false), 1500)
  }
  return [asking, askAgain]
}

/** The sign-in is renewed after all: what the screen could not read meanwhile, or still shows from the kept copy, is read
 *  now, without a tap. */
function useCatchUp(trouble: boolean): void {
  const qc = useQueryClient()
  const before = useRef(trouble)
  useEffect(() => {
    if (before.current && !trouble) void qc.refetchQueries({ type: 'active', predicate: q => q.state.status === 'error' || q.state.isInvalidated })
    before.current = trouble
  }, [trouble, qc])
}
