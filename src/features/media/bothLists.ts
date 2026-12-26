import { fitOf, searchWords } from './librarySearch'
import type { MediaType } from './types'

// Films and shows as one list, where TMDB answers them apart (Discover, the search). Pure (scripts/verify-media-search.cjs).
// A list is read in steps ("Show more"): the two are joined step by step, so a later step never moves what is on screen.

/** A title of such a list: its type, and the step it came with. */
export interface Row { type: MediaType; step: number }

/** One type's steps as one run, each title once. */
export function rowsOf<T extends { id: number }>(type: MediaType, pages: readonly { results: readonly T[] }[]): (T & Row)[] {
  const seen = new Set<number>()
  return pages.flatMap((p, step) => p.results.filter(r => !seen.has(r.id) && seen.add(r.id)).map(r => ({ ...r, type, step })))
}

/** How many steps every list has answered: one that is still on its way holds that step back, one at its end doesn't. */
export function wholeSteps(lists: readonly { pages: number; more: boolean }[]): number {
  const waiting = lists.filter(l => l.more).map(l => l.pages)
  return waiting.length ? Math.min(...waiting) : Math.max(0, ...lists.map(l => l.pages))
}

/** The runs as one, step by step. `merge` puts one step's together. */
export function joined<R extends Row>(runs: readonly (readonly R[])[], steps: number, merge: (parts: readonly (readonly R[])[]) => R[]): R[] {
  if (runs.length === 1) return [...runs[0]]
  return Array.from({ length: steps }, (_, step) => merge(runs.map(run => run.filter(r => r.step === step)))).flat()
}

/** One of each in turn, so neither buries the other; what one has more of comes after. */
export function inTurns<R>(parts: readonly (readonly R[])[]): R[] {
  const longest = Math.max(0, ...parts.map(p => p.length))
  return Array.from({ length: longest }, (_, i) => parts.flatMap(p => p.slice(i, i + 1))).flat()
}

export interface Found { title: string; year: number | null; votes: number }
/**
 * Best match first: each type stays in TMDB's own order, and of the two next in line the one whose title fits the words
 * better goes first (librarySearch's rule: the very title, one that begins with the words, one whose words do, the rest);
 * of two that fit as well, the one more people have voted on.
 */
export function bestFirst<R extends Found>(words: string): (parts: readonly (readonly R[])[]) => R[] {
  const asked = searchWords(words)
  const before = (a: R, b: R) => fitOf(a, asked) - fitOf(b, asked) || b.votes - a.votes
  return parts => parts.reduce<R[]>((all, part) => {
    const out: R[] = []
    let i = 0, k = 0
    while (i < all.length || k < part.length) out.push(k >= part.length || (i < all.length && before(all[i], part[k]) <= 0) ? all[i++] : part[k++])
    return out
  }, [])
}

/** What a read in steps says of itself (useInfiniteQuery's own names). */
export interface SteppedRead<T> {
  data?: { pages: readonly { results: readonly T[] }[] }
  error: unknown
  isLoading: boolean; isError: boolean; isFetching: boolean; isPlaceholderData: boolean
  hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean
  fetchNextPage: () => unknown
  refetch: () => unknown
}
export interface TypeRead<T> { type: MediaType; read: SteppedRead<T> }

/** One or two such reads as one. A type that failed beside one that answered is `missing`: said, with the other's titles there. */
export function asOne<T>(reads: readonly TypeRead<T>[]) {
  const any = (is: (r: SteppedRead<T>) => boolean) => reads.some(r => is(r.read))
  const pagesOf = (r: TypeRead<T>) => r.read.data?.pages.length ?? 0
  const failed = reads.filter(r => r.read.isError), broken = failed.length > 0 && failed.length === reads.length
  const steps = wholeSteps(reads.map(r => ({ pages: pagesOf(r), more: r.read.hasNextPage && !r.read.isError })))
  return {
    /** Steps every type has answered; `asked`: the most any of them has. */
    steps, asked: Math.max(0, ...reads.map(pagesOf)),
    isLoading: any(r => r.isLoading), isFetching: any(r => r.isFetching), isPlaceholderData: any(r => r.isPlaceholderData),
    hasNextPage: any(r => r.hasNextPage), isFetchingNextPage: any(r => r.isFetchingNextPage),
    /** Nothing can be shown. */
    isError: broken, error: broken ? failed[0].read.error : null,
    missing: broken ? [] : failed.map(r => r.type),
    /** The next step, of each type that hasn't got it yet. */
    fetchMore: () => { for (const r of reads) if (r.read.hasNextPage && !r.read.isFetchingNextPage && pagesOf(r) <= steps) void r.read.fetchNextPage() },
    /** What failed, once more. */
    retry: () => { for (const { read } of failed) void (read.isFetchNextPageError ? read.fetchNextPage() : read.refetch()) },
    refetch: () => { for (const { read } of reads) void read.refetch() },
  }
}
