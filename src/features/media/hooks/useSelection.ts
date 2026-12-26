import { useCallback, useRef, useState } from 'react'
import { toast } from '../../../app/store'
import { MOST_TITLES } from '../libraryModel'

const NONE: ReadonlySet<string> = new Set()

/**
 * Ticked titles by their key. On from the first tick (or `start`) until Done, Esc or Back (SelectionBar); scrolling, filters,
 * the search and All | Shows | Movies leave them ticked. Never more than one action takes (MOST_TITLES).
 */
export function useSelection() {
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
  /** What is ticked now, ahead of the next drawing: two quick taps are two ticks. */
  const now = useRef(picked)
  /** Where a Shift-click's range begins: the last one ticked. */
  const anchor = useRef<string | null>(null)
  const set = useCallback((next: ReadonlySet<string> | null) => {
    if (next && next.size > MOST_TITLES) toast.info(`${MOST_TITLES} titles at most at once`)
    now.current = next && next.size > MOST_TITLES ? new Set([...next].slice(0, MOST_TITLES)) : next
    setPicked(now.current)
  }, [])

  const start = useCallback(() => set(now.current ?? NONE), [set])
  const end = useCallback(() => { anchor.current = null; set(null) }, [set])
  const toggle = useCallback((key: string) => {
    anchor.current = key
    const next = new Set(now.current)
    if (!next.delete(key)) next.add(key)
    set(next)
  }, [set])
  const add = useCallback((keys: readonly string[]) => set(new Set([...now.current ?? NONE, ...keys])), [set])
  /** Everything between the last one ticked and this one, in the order on screen. */
  const range = useCallback((key: string, order: readonly string[]) => {
    const from = anchor.current ? order.indexOf(anchor.current) : -1, to = order.indexOf(key)
    if (from < 0 || to < 0) toggle(key)
    else add(order.slice(Math.min(from, to), Math.max(from, to) + 1))
  }, [toggle, add])
  const drop = useCallback((keys: readonly string[]) => {
    if (!now.current) return
    const gone = new Set(keys)
    set(new Set([...now.current].filter(k => !gone.has(k))))
  }, [set])
  /** After an action: what it dealt with is unticked (one that failed stays); with nothing left, selecting is over. */
  const settle = useCallback((done: readonly string[]) => { drop(done); if (now.current?.size === 0) end() }, [drop, end])
  return { on: picked !== null, picked: picked ?? NONE, start, end, toggle, range, add, drop, settle }
}
