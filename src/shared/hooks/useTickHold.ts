import { useSyncExternalStore } from 'react'

// A tick you can see (owner, 25.12.2026: "it's important that they are visible at least a bit"). A ticked row used to
// change group in the same frame: the tick was drawn somewhere else, or nowhere. Now the row waits where it was tapped,
// ticked, for a moment; then the list moves it. Only the row's PLACE waits: the write goes out and every count changes
// on the tap. One store for every list, so a row shown twice (Home and Personal) waits in both.

/** How long a ticked row stays where it was tapped: the check draws and the line crosses the words, then it goes. */
export const TICK_HOLD_MS = 700

let held: ReadonlySet<string> = new Set()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()

function change(id: string, on: boolean) {
  const next = new Set(held)
  if (on) next.add(id)
  else next.delete(id)
  held = next
  listeners.forEach(l => l())
}

/** The owner's own tap ticked this row (never a sync or a load). */
export function holdTick(id: string): void {
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => drop(id), TICK_HOLD_MS))
  change(id, true)
}

/** Longer than an answer on the tap needs to reach the lists, shorter than anyone sees. */
const RELEASE_MS = 80

function drop(id: string) {
  timers.delete(id)
  if (held.has(id)) change(id, false)
}

/** Taken back (tapped again). A moment later, once the row reads open again: released first, it would leave its place done
 *  and come back open. */
export function releaseTick(id: string): void {
  if (!held.has(id)) return
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => drop(id), RELEASE_MS))
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const now = () => held

/**
 * For a list: the rows ticked here a moment ago. One that puts done rows elsewhere (another group, Picked up, off the
 * list) keeps these in their old place: `const away = isDone(row) && !held.has(row.id)`.
 */
export function useTickHold(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, now, now)
}

/** For one row: whether it was ticked here a moment ago (`Tick justDone`, `.motion-strike-in` on its words). */
export function useTickedNow(id: string): boolean {
  return useSyncExternalStore(subscribe, () => held.has(id), () => false)
}
