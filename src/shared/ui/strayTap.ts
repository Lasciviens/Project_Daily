/** The second half of a double tap comes within this time (as games/popup/tapGuard's OPENED_REST_MS). */
export const STRAY_TAP_MS = 350

let until = 0
const swallow = (e: MouseEvent) => {
  // `detail` 0: Enter, Space or a screen reader pressed it — meant, never half of a tap.
  if (e.detail === 0 || performance.now() > until) return
  e.preventDefault()
  e.stopPropagation()
}

/**
 * For the next moment a tap does nothing. Called where a sheet of one-tap answers comes up over the finger, and where it goes: the
 * second half of a double tap had answered "When did you watch it?" with Unknown date, and the one after it hit Dropped under it
 * (29.12.2026).
 */
export function dropStrayTap(): void {
  if (until === 0) document.addEventListener('click', swallow, true)
  until = performance.now() + STRAY_TAP_MS
}
