// Pure pieces of the motion test set (THEME.md §7): number easing, what a
// count-up shows mid-way, and when it runs at all.
// Import-free so scripts/verify-truncate-and-motion.cjs can check them.

/** Fast start, gentle landing — the curve every count-up and ring sweep uses. */
import { num } from '../utils/number'

export function easeOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return 1 - Math.pow(1 - c, 3)
}

/** The value `t` (already eased, 0..1) of the way from `from` to `to`. */
export function tweenValue(from: number, to: number, t: number): number {
  if (t >= 1) return to
  if (t <= 0) return from
  return from + (to - from) * t
}

/** Rounds to `decimals` places without float noise (0.1 + 0.2 → 0.3). */
export function roundTo(value: number, decimals: number): number {
  const f = Math.pow(10, Math.max(0, decimals))
  return Math.round(value * f) / f
}

/** The text a count-up shows: fixed decimals, so its width doesn't jump between frames. */
export function formatTweenNumber(value: number, decimals = 0): string {
  return num(roundTo(value, decimals), Math.max(0, decimals))
}

/**
 * The longer of two renderings of a number — the room a count-up keeps so the
 * text after it doesn't move while the digit count changes (tabular digits
 * give every digit the same width, but not the same number of digits). Ties
 * keep the first.
 */
export function widerText(a: string, b: string): string {
  return b.length > a.length ? b : a
}

/**
 * The share a ring draws: nothing before its first sweep (it fills from empty),
 * then the last REAL value while a new one loads — a placeholder would drain
 * it and refill it — and otherwise the value itself.
 */
export function ringShare(opts: { armed: boolean; ready: boolean; value: number; lastReal: number }): number {
  if (!opts.armed) return 0
  return opts.ready ? opts.value : opts.lastReal
}

/**
 * Should the number animate from what it shows now to `next`? Only a real
 * change of a finite number: a refetch that brings the same value back, a
 * NaN/Infinity or a disabled setting never animates.
 */
export function shouldTween(from: number | null, next: number, enabled: boolean): boolean {
  if (!enabled || from == null) return false
  if (!Number.isFinite(from) || !Number.isFinite(next)) return false
  return from !== next
}
