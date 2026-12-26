/**
 * TEMPORARY, for the pictures the owner picks from (26.12.2026): localStorage `look` = a | b draws Home and Personal in a
 * compact variant on a phone (sideways too). Without it, and on every wider screen, nothing changes. Read once, at start.
 * Goes when a variant is picked: its branch becomes the code, the other one and this file are deleted.
 *   a  "Same content, tight"
 *   b  Home "What matters now", Personal "Short" (both with a's rows and brief)
 */
export type Look = 'a' | 'b' | null

function readLook(): Look {
  try {
    if (!window.matchMedia('(max-width: 767px), ((pointer: coarse) and (max-height: 499px))').matches) return null
    const v = localStorage.getItem('look')
    return v === 'a' || v === 'b' ? v : null
  } catch { return null }
}

export const LOOK: Look = readLook()
/** Either variant: the tight brief and the tight rows. */
export const TIGHT = LOOK !== null
