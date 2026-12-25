import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw, TriangleAlert } from 'lucide-react'
import { readsInTrouble } from '../../shared/query/readTrouble'
import { Button } from '../../shared/ui'

/** The cache speaks up for every answer; the screen's reads are gone through once for all that came together. */
const TOGETHER_MS = 150

/**
 * One line over the page while something of the owner's own data on it could not be read (readTrouble.ts): a card without
 * its data looks like one with nothing in it. It goes by itself once the reads are in. Its code comes right after the page.
 */
export function ReadTrouble() {
  const qc = useQueryClient()
  const failed = useRef<ReadonlySet<string>>(new Set())
  const [there, setThere] = useState(false)
  const [asking, setAsking] = useState(false)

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
    <div role="status">
      {there && (
        <div className="px-4 pt-3 sm:px-6 lg:px-8">
          <div data-tone="warn" className="tone-soft flex w-fit max-w-full items-center gap-2.5 rounded-row py-1 pl-3 pr-1 text-body text-fg">
            <TriangleAlert aria-hidden className="tone-text h-4 w-4 shrink-0" />
            {/* One line on a phone: there the first sentence says it, a screen reader hears both. */}
            <span className="min-w-0"><b className="font-semibold">Some data didn’t load.</b><span className="max-sm:sr-only"> What looks empty may not be.</span></span>
            <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={asking} onClick={again} className="shrink-0">Try again</Button>
          </div>
        </div>
      )}
    </div>
  )
}
