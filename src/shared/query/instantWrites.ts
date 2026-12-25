import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { restoreCache, snapshotCache, type CacheSnapshot } from './cachePatch'

// What stands behind a mutation's `instant` (useMutationWithFeedback): taps shown before they are stored.

/** Runs `show` on the cached answers under `root`. `undo` takes exactly that off again, whatever else has changed since:
 *  its code (takeBack.ts) is only needed once something fails. */
export function shown(qc: QueryClient, root: QueryKey, show: () => void): { before: CacheSnapshot; undo: () => void } {
  const before = snapshotCache(qc, root)
  show()
  const after = snapshotCache(qc, root)
  return { before, undo: () => { void import('./takeBack').then(m => m.takeBack(qc, before, after), () => restoreCache(qc, before)) } }
}

const undos = new WeakMap<object, () => void>()

/** Shows one tap. Answers what was cached before it, which `takeBack` also knows it by. */
export async function showTap(qc: QueryClient, root: QueryKey, show: () => void): Promise<CacheSnapshot> {
  await qc.cancelQueries({ queryKey: root })
  const { before, undo } = shown(qc, root, show)
  undos.set(before, undo)
  return before
}

/** Its write failed: that tap goes, never the ones around it. */
export const takeBack = (before: unknown) => { undos.get(before as object)?.() }

const due = new Map<unknown, unknown[]>()

/** What writes to one root changed is read again once the last of them has landed: a read from before that one would take
 *  its tap off the screen. Answers what to read now (nothing while another is on its way). */
export function dueNow<T>(qc: QueryClient, root: QueryKey, targets: readonly T[]): T[] {
  const all = [...(due.get(root[0]) ?? []) as T[], ...targets]
  if (qc.isMutating({ predicate: m => m.meta?.instant === root[0] }) > 1) { due.set(root[0], all); return [] }
  due.delete(root[0])
  return [...new Map(all.map(t => [JSON.stringify(t), t])).values()]
}

const lanes = new Map<string, Promise<unknown>>()

/**
 * Writes to one thing go one after the other, so of two quick taps the last is what is stored; different things go at the
 * same time, so a list ticked off fast is on its way at once and not one row after another.
 */
export function inOrder<T>(lane: string, write: () => Promise<T>): Promise<T> {
  const mine = lanes.get(lane)?.then(write, write) ?? write()
  const done = () => { if (lanes.get(lane) === mine) lanes.delete(lane) }
  lanes.set(lane, mine)
  mine.then(done, done)
  return mine
}
