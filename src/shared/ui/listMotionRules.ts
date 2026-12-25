// What a changed list does (listMotionEngine.ts). Pure: scripts/verify-everyday-taps.cjs checks it.

/** A row leaving: it fades and slides a little, and the gap closes behind it. */
export const LEAVE_MS = 320
/** A row arriving (added, or back by Undo): the gap opens and it fades in. */
export const ENTER_MS = 320
export const LIST_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
/** After its scope changed, a list's next rows are the switch, not somebody leaving. */
export const SWITCH_MS = 1200
/** More rows than this at once is another list (a filter, a clear-out of a long page), not a row leaving. */
export const MAX_ROWS = 12

export interface ListChange {
  removed: number
  added: number
  /** The list had rows before (a first load never arrives row by row). */
  hadRows: boolean
  /** Its `data-list-scope` changed a moment ago (SWITCH_MS): another day, tab or filter. */
  scopeChanged: boolean
  /** The OS asks for less motion. */
  reduced: boolean
}

/** Rows leave, rows arrive, or nothing moves. Rows that come and go in one moment are a row swapped for itself (a saved
 *  row taking its draft's place) or another list: neither is somebody leaving. */
export function listChangeMotion(c: ListChange): 'leave' | 'enter' | null {
  if (c.reduced || c.scopeChanged) return null
  if (c.removed > 0 && c.added === 0) return c.removed <= MAX_ROWS ? 'leave' : null
  if (c.added > 0 && c.removed === 0) return c.hadRows && c.added <= 3 ? 'enter' : null
  return null
}
