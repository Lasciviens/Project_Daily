// What the shared controls do when they change (controlMotionEngine.ts). Pure: scripts/verify-shared-controls.cjs.

/** The highlight travels to the tab that was tapped. */
export const SLIDE_MS = 300
export const SLIDE_EASE = 'cubic-bezier(0.3, 0.7, 0.2, 1)'
/** The glass switch: the edge that leads gets there first and the other one follows, so the pill stretches as it travels;
 *  it is lifted until it has nearly landed. */
export const GLASS_LEAD_MS = 300
export const GLASS_TRAIL_MS = 440
export const GLASS_LAND_MS = 260
export const GLASS_EASE = 'cubic-bezier(0.3, 1.18, 0.4, 1)'

export interface Span { left: number; right: number }

/** Where the pill is while a finger drags it: its middle under the finger, as wide as the segments it lies between, never
 *  outside the row. `over`: the segment its middle is on. */
export function dragged(x: number, segments: readonly Span[]): Span & { over: number } {
  const mid = (s: Span) => (s.left + s.right) / 2, wide = (s: Span) => s.right - s.left
  const first = segments[0], last = segments[segments.length - 1]
  const at = Math.min(Math.max(x, mid(first)), mid(last))
  let i = 0
  while (i < segments.length - 2 && at > mid(segments[i + 1])) i++
  const a = segments[i], b = segments[Math.min(i + 1, segments.length - 1)]
  const share = mid(b) > mid(a) ? (at - mid(a)) / (mid(b) - mid(a)) : 0
  const width = wide(a) + (wide(b) - wide(a)) * share
  return { left: at - width / 2, right: at + width / 2, over: share > 0.5 ? Math.min(i + 1, segments.length - 1) : i }
}

/** What the page shows under its own tabs comes up as the highlight arrives. */
export const TAB_FADE_MS = 200
/** A section opens or closes under its heading. */
export const SECTION_MS = 280
/** A menu unfolds from its button, and is gone faster than it came. */
export const PANEL_IN_MS = 200
export const PANEL_OUT_MS = 110
/** The digits that changed roll over. */
export const ROLL_MS = 440

/** A step to another day, week, month or page: the new content comes from the side it lies on. */
export const STEP_MS = 240
export const STEP_PX = 14
/** An icon that fills: heart, star, bookmark. */
export const POP_MS = 380

/** Which side the new content comes from: 1 = later, from the right; -1 = earlier, from the left; 0 = no step. The value is
 *  a date, a month or a number ("2026-12-25", "3"), after what it is a step of, if that can change too ("week:2026-12-21"). */
export function stepOf(was: string | null, now: string | null): 1 | -1 | 0 {
  if (!was || !now || was === now) return 0
  const cut = (s: string) => [s.slice(0, s.lastIndexOf(':') + 1), s.slice(s.lastIndexOf(':') + 1)]
  const [a, from] = cut(was), [b, to] = cut(now)
  if (a !== b) return 0
  const n = Number(from), m = Number(to)
  return (Number.isFinite(n) && Number.isFinite(m) ? m > n : to > from) ? 1 : -1
}

export interface Tab { on: boolean; wasOn: boolean }

/** From which tab to which the highlight moves: exactly one went off and one on. A row of filters where each has its own
 *  on and off is no such row, and nor is a first drawing. */
export function slideOf<T extends Tab>(changed: readonly T[]): { from: T; to: T } | null {
  const off = changed.filter(t => t.wasOn && !t.on), on = changed.filter(t => !t.wasOn && t.on)
  return off.length === 1 && on.length === 1 ? { from: off[0], to: on[0] } : null
}

/** Where a panel unfolds from: the edge at its button. `placement` is Headless UI's ("bottom end"). */
export function panelFolded(placement: string): { clip: string; shift: string } {
  const up = placement.startsWith('top')
  // Past the edges on the open sides, so the shadow is never cut.
  return { clip: up ? 'inset(100% -40px -40px -40px)' : 'inset(-40px -40px 100% -40px)', shift: up ? '0 6px' : '0 -6px' }
}
export const PANEL_OPEN = 'inset(-40px -40px -40px -40px)'

export interface RollCell { was: string; now: string; rolls: boolean }

/** A number's characters, old and new, lined up from the right (its digits' places). Null when it is no number changing
 *  into another ("—" becoming 82.4): nothing to roll. */
export function rollCells(was: string, now: string): RollCell[] | null {
  if (was === now || !/\d/.test(was) || !/\d/.test(now)) return null
  const n = Math.max(was.length, now.length)
  const a = was.padStart(n, ' '), b = now.padStart(n, ' ')
  // A space inside the number (its thousands, trim() eats that one too) keeps its place; the padding before it has none.
  const cell = (c: string, inside: boolean) => (c.trim() ? c : inside ? '\u00a0' : '')
  const cells = Array.from({ length: n }, (_, i) => ({ was: cell(a[i], i >= n - was.length), now: cell(b[i], i >= n - now.length), rolls: a[i] !== b[i] }))
  return cells
}

/** Up when it grew, down when it shrank. */
export function rollsUp(was: string, now: string): boolean {
  const num = (s: string) => Number(s.replace(/−/g, '-').replace(/[^\d.-]/g, '')) || 0
  return num(now) >= num(was)
}
