import type { Query } from '@tanstack/react-query'

// Which failed reads the shell's line speaks of (ReadTrouble.tsx): the owner's own data, on the screen now, with nothing
// kept to show instead. A card that says "Nothing yet" for such a read says something untrue. Pure (verify-read-trouble).

/** Answers of the database that are no failure of the moment: no such row, a table or column a migration has yet to bring, no right to it. Try again would change nothing. */
const SETTLED: ReadonlySet<string> = new Set(['PGRST116', 'PGRST200', 'PGRST201', 'PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883', '42501'])

/** The database (or the way to it) failed: supabase-js's own error object. An outside service, or a sentence written by an api module, is an Error of another kind and is said where it happens. */
export function isDatabaseFailure(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false
  const { code, message } = e as { code?: unknown; message?: unknown }
  // A gateway's page instead of an answer has no code at all: a plain object with the text in it.
  if (!('details' in e) && (e instanceof Error || typeof message !== 'string')) return false
  return typeof code !== 'string' || !SETTLED.has(code)
}

/** For a read of the app's frame (the bell's number), no part of the page under the line. Goes into the query's `meta`. */
export const NOT_THE_PAGE = { notThePage: true } as const

type Read = Pick<Query, 'state' | 'meta' | 'queryHash'>
const nothingToShow = ({ state }: Read): boolean => state.data === undefined

const isTrouble = (q: Read): boolean =>
  q.state.status === 'error' && nothingToShow(q) && q.meta?.notThePage !== true && isDatabaseFailure(q.state.error)

/**
 * The reads in trouble, by their hash, among those on the screen. One that failed `before` and is being asked again (by the
 * line, a return to the app, a save) stays in it until its answer is known: the cache calls it "pending" meanwhile, and
 * without the line its card would say "Nothing yet" once more.
 */
export function readsInTrouble(onScreen: readonly Read[], before: ReadonlySet<string>): Set<string> {
  return new Set(onScreen.filter(q => isTrouble(q) || (before.has(q.queryHash) && q.state.status === 'pending' && nothingToShow(q))).map(q => q.queryHash))
}
