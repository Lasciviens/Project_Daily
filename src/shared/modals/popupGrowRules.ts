// Pure decisions of "a popup grows out of the card that opened it" (THEME.md §7).
// Import-free so scripts/verify-motion-effects.cjs can check them.

/** The one view-transition name the origin and the popup's panel share (popupGrow.css styles it). */
export const POPUP_GROW_NAME = 'popup-grow'

/**
 * The attribute that marks the element a popup grows out of — `data-popup-origin=""` on a cover or a card.
 * Mark the picture when a card holds several actions, the card when its one press opens the popup.
 */
export const POPUP_ORIGIN_ATTR = 'data-popup-origin'

/** open() belongs to a press this soon after its click: the same handler, or a short await in it. */
export const GROW_PRESS_MS = 250

/** How long after the press a popup may still grow from it: its code may have to load first. */
export const GROW_CLAIM_MS = 1500

export interface Box { left: number; top: number; width: number; height: number }
export interface Viewport { width: number; height: number }

/** The box has a size and at least part of it is on screen. */
export function boxOnScreen(box: Box | null, viewport: Viewport): boolean {
  if (!box || box.width <= 0 || box.height <= 0) return false
  return box.left < viewport.width && box.left + box.width > 0 && box.top < viewport.height && box.top + box.height > 0
}

interface Shared {
  /** `document.startViewTransition` exists. */
  api: boolean
  /** The motion set runs (false under Reduce Motion). */
  motion: boolean
  /** The tab is on screen: a hidden document skips every view transition. */
  visible: boolean
  /** The origin's box now; null once it has left the page. */
  origin: Box | null
  viewport: Viewport
}

/** A press opened this popup: does it count as the popup's origin? Never a confirm, never a stale press. */
export function pressOpens(kind: string, pressAgeMs: number): boolean {
  return kind !== 'confirm' && pressAgeMs >= 0 && pressAgeMs <= GROW_PRESS_MS
}

/**
 * Does the popup grow out of its origin as it opens? Only one the host renders
 * (it has no leave transition to lose), soon enough after the press, and only
 * where the browser can do it; everything else keeps the usual enter animation.
 */
export function mayGrow(o: Shared & { hostRendered: boolean; ageMs: number }): boolean {
  return o.api && o.motion && o.visible && o.hostRendered && o.ageMs <= GROW_CLAIM_MS && boxOnScreen(o.origin, o.viewport)
}

/**
 * Is this ModalShell taking the place of an earlier one of the same popup — its loading shell, then the real
 * one? Then its own enter transition must not run on top of what the first one did. A sheet opened from inside
 * the popup is not that: the popup's own panel is still on the page.
 */
export function takesPlace(o: { opened: boolean; hadPanel: boolean; oldPanelOnPage: boolean }): boolean {
  return o.opened && o.hadPanel && !o.oldPanelOnPage
}

/**
 * Does the popup shrink back into its origin as it closes? Not after a drag
 * (the sheet is already on its way down), not after a Back the browser has
 * animated itself (the iPhone's edge swipe), and only while both ends are on the page.
 */
export function mayShrink(o: Shared & { panelOnPage: boolean; dragged: boolean; browserAnimated: boolean }): boolean {
  return o.api && o.motion && o.visible && o.panelOnPage && !o.dragged && !o.browserAnimated && boxOnScreen(o.origin, o.viewport)
}
