// What the shared controls do when they change (controlMotionEngine.ts). Pure: scripts/verify-shared-controls.cjs.

/** The highlight travels to the tab that was tapped. */
export const SLIDE_MS = 300
export const SLIDE_EASE = 'cubic-bezier(0.3, 0.7, 0.2, 1)'
/** What the page shows under its own tabs comes up as the highlight arrives. */
export const TAB_FADE_MS = 200
/** A section opens or closes under its heading. */
export const SECTION_MS = 280
/** A menu unfolds from its button, and is gone faster than it came. */
export const PANEL_IN_MS = 200
export const PANEL_OUT_MS = 110
/** The digits that changed roll over. */
export const ROLL_MS = 440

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
  const cells = Array.from({ length: n }, (_, i) => ({ was: a[i].trim() ? a[i] : '', now: b[i].trim() ? b[i] : b[i] === ' ' && i >= n - now.length ? '\u00a0' : '', rolls: a[i] !== b[i] }))
  return cells
}

/** Up when it grew, down when it shrank. */
export function rollsUp(was: string, now: string): boolean {
  const num = (s: string) => Number(s.replace(/[^\d.-]/g, '')) || 0
  return num(now) >= num(was)
}
