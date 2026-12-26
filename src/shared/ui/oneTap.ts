import { useRef } from 'react'

/** The second of two hurried taps comes within this time. */
export const ONE_TAP_MS = 600

/** Whether a tap at `now` counts, after one that counted at `last` (null: none yet). */
export const countsAsTap = (last: number | null, now: number): boolean => last === null || now - last >= ONE_TAP_MS

/**
 * A save takes one tap. On a slow phone the second of a hurried double tap lands before `loading` is drawn, or while the popup is
 * already closing, and saved the thing twice (26.12.2026: two games, two subscriptions).
 */
export function useOneTap(): () => boolean {
  const last = useRef<number | null>(null)
  return () => {
    const now = performance.now()
    if (!countsAsTap(last.current, now)) return false
    last.current = now
    return true
  }
}
