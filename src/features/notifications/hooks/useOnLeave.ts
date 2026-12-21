import { useEffect, useRef } from 'react'

/** Leaves not yet run, by key: a row of the same key mounted again at once (React's development double mount, a row
 *  moved in one render) takes its leave back. */
const pending = new Map<string, number>()

/**
 * Runs `onLeave` once when the component goes away for good — its list is left (the page or the drop-down closed) or
 * replaced (another tab or type) — and not when a component of the same `key` is mounted again in the same moment.
 * The latest `onLeave` runs (the row's newest facts). Nothing while `enabled` is false.
 */
export function useOnLeave(key: string, enabled: boolean, onLeave: () => void) {
  const latest = useRef(onLeave)
  useEffect(() => { latest.current = onLeave })
  useEffect(() => {
    if (!enabled) return
    const waiting = pending.get(key)
    if (waiting !== undefined) { window.clearTimeout(waiting); pending.delete(key) }
    return () => {
      pending.set(key, window.setTimeout(() => { pending.delete(key); latest.current() }, 0))
    }
  }, [key, enabled])
}
