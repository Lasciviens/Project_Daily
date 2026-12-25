// The thin door to controlMotionEngine.ts: every page downloads this, and the engine comes once the page has drawn.
type Engine = typeof import('./controlMotionEngine')
let engine: Engine | null = null
/** What was asked before it was there. */
const waiting = new Set<() => void>()

/** For `useIdlePreload` (AppShell). Offline or a stale chunk: the controls change as they always did. */
export const CONTROL_MOTION_PARTS = [{ preload: () => import('./controlMotionEngine').then(m => { m.install(); engine = m; waiting.forEach(run => run()); waiting.clear() }, () => {}) }] as const

/** `el` shows `now` in place of `was`. */
export const rollDigits = (el: HTMLElement, was: string, now: string): void => engine?.roll(el, was, now)

/** `el` (an icon) was picked: it swells for a moment, where the finger is. */
export const popIcon = (el: Element | null): void => engine?.pop(el)

/** `el`'s content was swapped; it was `from` px tall. */
export const easeHeight = (el: HTMLElement, from: number): void => engine?.easeHeight(el, from)

/** Tints `el` once `value` is on screen, when another one was the last time (`Arrived`). Answers how to stop. */
export function whenSeen(el: HTMLElement, id: string, value: string, news: () => boolean): () => void {
  let stop = () => { waiting.delete(run) }
  const run = () => { stop = engine!.watchArrival(el, id, value, news) }
  if (engine) run()
  else waiting.add(run)
  return () => stop()
}
