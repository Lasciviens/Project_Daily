// The thin door to controlMotionEngine.ts: every page downloads this, and the engine comes once the page has drawn.
type Engine = typeof import('./controlMotionEngine')
let engine: Engine | null = null

/** For `useIdlePreload` (AppShell). Offline or a stale chunk: the controls change as they always did. */
export const CONTROL_MOTION_PARTS = [{ preload: () => import('./controlMotionEngine').then(m => { m.install(); engine = m }, () => {}) }] as const

/** `el` shows `now` in place of `was`. */
export const rollDigits = (el: HTMLElement, was: string, now: string): void => engine?.roll(el, was, now)
