// A status or a rating is written by one tap, so a tap counts only when it was meant: not the end of a scroll, not the
// touch that stops one, not the second half of a double tap on the cover that opened the popup. Pure:
// scripts/verify-game-popup.cjs.

export interface Press { x: number; y: number; /** performance.now() */ at: number; /** How far the popup was scrolled. */ scrolled: number }

/** A finger may tremble this far, in px. */
export const STILL_PX = 10
/** A press this soon after the last scroll only stops it. */
export const SCROLL_REST_MS = 120
/** A press this soon after the popup came up was meant for what was there before. */
export const OPENED_REST_MS = 350

export function isMeantTap(o: {
  /** Where the press began; null: no pointer at all (the keyboard, a screen reader). */
  press: Press | null
  /** Where and at what depth it ended. */
  x: number; y: number; scrolled: number
  openedAt: number
  /** The last scroll before the press; 0: none. */
  scrolledAt: number
}): boolean {
  const { press } = o
  if (!press) return true
  if (Math.hypot(o.x - press.x, o.y - press.y) > STILL_PX || o.scrolled !== press.scrolled) return false
  if (o.scrolledAt > 0 && press.at - o.scrolledAt < SCROLL_REST_MS) return false
  return press.at - o.openedAt >= OPENED_REST_MS
}
