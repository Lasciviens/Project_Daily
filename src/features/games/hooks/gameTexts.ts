import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { fetchGameTexts, fetchGameTextsFor } from '../api/gamesApi'
import { LIBRARY_STALE_MS } from './useGameLibrary'
import { LONG_TEXTS, hasText, type Game, type GameTexts, type LongText } from '../types'

// An opened game's long texts — description and storyline — and reading them ahead (lead, 24.12.2026: opening a
// game must not get slower).
// The lists hold only a text's first character, so the words are one small read per game — which put the
// description on screen a round trip after the tap. Two things bring it back to "at once":
//  - a press, a focus or a selection of a card starts that game's read before the detail opens (startGameTexts);
//  - in a quiet moment the texts of the games now on screen are read in ONE request (readGameTextsAhead) and held
//    in the store below, where the opened game's read finds its answer (useGameTexts' initialData).
// The store is one entry of the query cache with `gcTime: 0`, holding a Map that is filled in place: it lives
// while the Games page watches it and goes with the cache on sign-out. Neither it nor an opened game's texts are
// ever written to the device's kept copy (persistRules.NEVER_KEPT_UNDER: read ahead or opened for a whole library
// they would put the 1.9 MB of texts back there), and so neither makes the copy save itself (persist.ts saves
// only for a change to an answer it keeps).

export const TEXTS_QK = ['games', 'texts'] as const
export const AHEAD_QK = ['games', 'texts-ahead'] as const
/** At most this many games' texts in one read-ahead request (about a screen of covers). */
export const AHEAD_MAX = 30

/** What a texts read needs of a row: its id, its texts' starts, and when it last changed. */
export type TextsRow = Pick<Game, 'id' | 'updated_at' | LongText>

interface AheadEntry { texts: GameTexts; /** The row the texts were read for (stampOf). */ stamp: string; /** When they were read. */ at: number }
type AheadStore = Map<string, AheadEntry>

/** One opened game's texts: the read every screen shares. */
export const gameTextsQuery = (id: string) => queryOptions({
  queryKey: [...TEXTS_QK, id],
  queryFn: ({ signal }) => fetchGameTexts(id, signal),
  staleTime: LIBRARY_STALE_MS,
})

const NO_TEXTS: GameTexts = Object.freeze({ description: null, storyline: null })

/**
 * What a screen is told of an opened game's texts, from what the row says and what the read holds. The row
 * decides first: when it says the game has no long text, that is the answer — whatever an earlier read left in
 * the cache (a scrape undone, a text cleared elsewhere, must not come back from there). A failure is said at the
 * first failed try, while the read still tries again.
 */
export function openedTexts(o: { has: boolean; data: GameTexts | undefined; isError: boolean; failureCount: number }): { texts: GameTexts; ready: boolean; failed: boolean } {
  if (!o.has) return { texts: NO_TEXTS, ready: true, failed: false }
  if (o.data) return { texts: o.data, ready: true, failed: false }
  return { texts: NO_TEXTS, ready: false, failed: o.isError || o.failureCount > 0 }
}

/** Whether the row says the game has any long text (none: nothing is ever asked). */
export const hasAnyText = (row: TextsRow): boolean => LONG_TEXTS.some(k => hasText(row[k]))

// A read-ahead answer belongs to the row it was read for: every change of a game moves its `updated_at`
// (089's trigger), and a text added or cleared changes its starts — either makes the answer unusable.
const stampOf = (row: TextsRow) => `${row.updated_at}|${LONG_TEXTS.map(k => (hasText(row[k]) ? 1 : 0)).join('')}`

const prepared = new WeakSet<QueryClient>()
/** The store, while the page watches it (aheadStoreQuery); undefined otherwise — then nothing is read ahead. */
function store(qc: QueryClient): AheadStore | undefined {
  // Set before the entry can exist: built with the default cache time it would be kept on the device.
  if (!prepared.has(qc)) { prepared.add(qc); qc.setQueryDefaults(AHEAD_QK, { gcTime: 0, staleTime: Infinity }) }
  return qc.getQueryData<AheadStore>(AHEAD_QK)
}

/** The texts read ahead for this row, if they still belong to it. */
export function aheadTexts(qc: QueryClient, row: TextsRow): AheadEntry | null {
  const hit = store(qc)?.get(row.id)
  return hit && hit.stamp === stampOf(row) ? hit : null
}

/** Drops what was read ahead for a game (its texts were edited here). */
export function forgetAhead(qc: QueryClient, id: string): void {
  store(qc)?.delete(id)
}

/** The store's entry for the page to watch (useQuery): never fetched, kept only while watched, born empty. */
export const aheadStoreQuery = (qc: QueryClient) => {
  store(qc)
  return queryOptions({
    queryKey: AHEAD_QK, queryFn: (): AheadStore => new Map(), initialData: (): AheadStore => new Map(),
    enabled: false, gcTime: 0, staleTime: Infinity, structuralSharing: false, notifyOnChangeProps: [],
  })
}

/**
 * A card was pressed, focused or selected: its game's texts are asked for now, so the answer is on its way (or
 * here) when the detail opens. Nothing is asked when the row has no long text, when the texts are in the cache
 * and fresh, or when they were read ahead.
 */
export function startGameTexts(qc: QueryClient, row: TextsRow): void {
  if (!hasAnyText(row) || aheadTexts(qc, row)) return
  void qc.prefetchQuery(gameTextsQuery(row.id))
}

const asking = new Set<string>()

/**
 * Reads ahead the texts of the given rows (the games on screen) in one request, into the store. Skipped: a game
 * without long texts, one whose texts are already here (opened, or read ahead for this row) and one being asked
 * for. A read ahead that fails changes nothing: the game's own read asks when it is opened. Answers how many
 * games were asked for (none while no page watches the store).
 */
export async function readGameTextsAhead(qc: QueryClient, rows: readonly TextsRow[]): Promise<number> {
  if (!store(qc)) return 0
  const want = rows
    .filter(r => hasAnyText(r) && !asking.has(r.id) && !aheadTexts(qc, r) && qc.getQueryData([...TEXTS_QK, r.id]) === undefined)
    .slice(0, AHEAD_MAX)
  if (!want.length) return 0
  for (const r of want) asking.add(r.id)
  try {
    const got = await fetchGameTextsFor(want.map(r => r.id))
    const at = Date.now(), kept = store(qc)
    if (kept) for (const r of want) { const texts = got.get(r.id); if (texts) kept.set(r.id, { texts, stamp: stampOf(r), at }) }
  } catch { /* nothing kept, nothing shown: the opened game reads its own texts */ } finally {
    for (const r of want) asking.delete(r.id)
  }
  return want.length
}
