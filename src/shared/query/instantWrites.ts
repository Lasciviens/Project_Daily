import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { restoreCache, snapshotCache, type CacheSnapshot } from './cachePatch'

// What stands behind a mutation's `instant` (useMutationWithFeedback): taps shown before they are stored.

interface Tap { show: () => void; failed: boolean }
/** An action's taps since none of it was on its way: the answers as they were before the first, and what each shows. */
interface Run { before: CacheSnapshot; taps: Tap[] }
const runs = new Map<string, Run>()

const waysBack = new WeakMap<object, () => void>()

/** Shows one tap. Answers what was cached before it, which `takeBack` also knows it by. */
export async function showTap(qc: QueryClient, action: string, root: QueryKey, show: () => void): Promise<CacheSnapshot> {
  await qc.cancelQueries({ queryKey: root })
  const before = snapshotCache(qc, root)
  let run = runs.get(action)
  if (!run) runs.set(action, run = { before, taps: [] })
  const tap: Tap = { show, failed: false }
  run.taps.push(tap)
  show()
  const mine = run
  waysBack.set(before, () => {
    tap.failed = true
    restoreCache(qc, mine.before)
    for (const t of mine.taps) if (!t.failed) t.show()
  })
  return before
}

/** Its write failed: that tap goes, never the ones around it. */
export const takeBack = (before: unknown) => { waysBack.get(before as object)?.() }

/** None of the action is on its way any more. */
export const endRun = (action: string) => { runs.delete(action) }

const lanes = new Map<string, Promise<unknown>>()

/**
 * Writes to one thing go one after the other, so of two quick taps the last is what is stored; different things go at the
 * same time, so a list ticked off fast is on its way at once and not one row after another.
 */
export function inOrder<T>(lane: string, write: () => Promise<T>): Promise<T> {
  const earlier = lanes.get(lane)
  const mine = earlier ? earlier.then(write, write) : write()
  lanes.set(lane, mine)
  const done = () => { if (lanes.get(lane) === mine) lanes.delete(lane) }
  mine.then(done, done)
  return mine
}
