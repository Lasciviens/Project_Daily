// Several titles changed at once: how many, how many side by side, and what is said about it. Pure (scripts/verify-media-many.cjs).

/** The most watches one Completed writes (libraryModel's MOST_TITLES: the most titles): a sync sends about 500 waiting changes to Trakt at a time, so these are there after a few. */
export const MOST_WATCHES = 2000
/** Titles worked on side by side. */
export const AT_ONCE = 4
/** One delete's answer holds what it took, for Undo; over 10,000 rows it holds nothing (144). Well under that, a group of titles goes in one call. */
const REMOVE_ROWS = 5000, REMOVE_TITLES = 25

export const nTitles = (n: number) => `${n.toLocaleString('en-GB')} title${n === 1 ? '' : 's'}`

/** Three names, then how many more: "Dune, Heat, Arrival and 9 more". */
export function names(all: readonly string[]): string {
  const more = all.length - 3
  if (more > 0) return `${all.slice(0, 3).join(', ')} and ${more} more`
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`
}

/** What was done, in one line: "10 titles → Dropped · 2 already · not Dune: TMDB didn't answer". */
export function resultLine({ done, noUndo, same = 0, waits = 0, failed }: {
  /** "10 titles → Dropped"; null when nothing was. */
  done: string | null
  /** An Undo that can't be offered is said: "no Undo". */
  noUndo?: string | false
  /** Left alone: they have it already. */
  same?: number
  /** Left alone: their watches wait for Trakt's dates. */
  waits?: number
  failed: readonly { title: string; why: string }[]
}): string {
  return [
    done,
    noUndo,
    same > 0 && `${same.toLocaleString('en-GB')} already`,
    waits > 0 && `${waits.toLocaleString('en-GB')} wait${waits === 1 ? 's' : ''} for Trakt's dates`,
    failed.length > 0 && `not ${names(failed.map(f => f.title))}: ${failed[0].why}`,
  ].filter(Boolean).join(' · ')
}

/** Runs `run` on every item, `atOnce` side by side; one that fails doesn't stop the rest. Answers in the items' own order. */
export async function eachOf<T, R>(items: readonly T[], run: (item: T) => Promise<R>, onProgress?: (done: number) => void, atOnce = AT_ONCE): Promise<({ item: T; ok: R } | { item: T; why: string })[]> {
  const out: ({ item: T; ok: R } | { item: T; why: string })[] = new Array(items.length)
  let next = 0, done = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++, item = items[i]
      try { out[i] = { item, ok: await run(item) } } catch (e) { out[i] = { item, why: (e as Error)?.message || 'Something went wrong' } }
      onProgress?.(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker))
  return out
}

/** Titles removed in one call: a few at a time, by the rows that go with each. A title bigger than a group goes alone. */
export function removeGroups<T>(items: readonly T[], rowsOf: (item: T) => number): T[][] {
  const groups: T[][] = []
  let rows = 0
  for (const item of items) {
    const n = rowsOf(item), group = groups[groups.length - 1]
    if (!group || group.length >= REMOVE_TITLES || rows + n > REMOVE_ROWS) { groups.push([item]); rows = n } else { group.push(item); rows += n }
  }
  return groups
}

/** The watches a change left on a title that weren't there before, and the ones it moved to another date: what its Undo takes back. */
export function watchChanges(before: readonly { id: string; watched_at: string | null }[], after: readonly { id: string; watched_at: string | null; source?: string }[]) {
  const was = new Map(before.map(w => [w.id, w.watched_at]))
  return {
    // Only the app's own: one the sync brought in meanwhile stays.
    added: after.filter(w => !was.has(w.id) && w.source === 'app').map(w => w.id),
    moved: after.filter(w => was.has(w.id) && was.get(w.id) !== w.watched_at).map(w => ({ id: w.id, at: was.get(w.id) ?? null })),
  }
}
