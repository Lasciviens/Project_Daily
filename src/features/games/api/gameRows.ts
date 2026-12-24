import { supabase } from '../../../integrations/supabase/client'
import { COLUMN_GROUPS, PLATFORM_LIST_COLUMNS, TEXT_START_CAST, columnName } from './gameColumns'
import type { GamePlatform } from '../types'

// What every read of `games` / `game_platforms` shares: the pre-migration answers, the paging, the named
// columns' retry and the client-side join of a game with its platform rows. No write and no hook here, so the
// reads other pages use (gameReadsApi.ts) bring this file and not the Games page's writes (gamesApi.ts).

// Pre-migration-safe (this app's standing convention — see wishesApi.ts): a
// missing-table READ degrades to an empty/default result instead of
// crashing the whole page, a missing-table WRITE throws a named error naming
// the migration explicitly rather than failing with an opaque Postgres
// message. Genuinely load-bearing here, unlike most other tables this
// pattern covers — Games used to read a fully-populated separate project,
// so until migration 089 is applied AND the RP5 data is imported, every one
// of these reads would otherwise 42P01 the entire page.
export const NOT_MIGRATED = 'Games database not set up yet (migration 089 not applied)'
// 42703 / PGRST204 — "column does not exist", the shape every pre-migration
// retry in this repo keys on (recipes.fiber_g's precedent).
export function isMissingColumn(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null
  return x?.code === '42703' || x?.code === 'PGRST204' || /column .* does not exist/i.test(x?.message ?? '')
}

export function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null
  return x?.code === '42P01' || x?.code === 'PGRST205' || /Could not find the table/i.test(x?.message ?? '')
}

// games + game_platforms are joined CLIENT-SIDE (this app's own established
// pattern — see hevyApi.ts's own workouts/exercises/sets join — rather than a
// SQL view. At this scale (a few hundred games, a few hundred platform rows)
// two plain selects cost nothing meaningful, and every future tweak to the
// shape is a normal code change instead of a hand-applied DROP/CREATE VIEW
// migration).
export function attachPlatforms<G extends { id: string }>(games: G[], platforms: GamePlatform[]): (G & { platforms: GamePlatform[] })[] {
  const byGame = new Map<string, GamePlatform[]>()
  for (const p of platforms) {
    const arr = byGame.get(p.game_id) ?? []
    arr.push(p)
    byGame.set(p.game_id, arr)
  }
  return games.map(g => ({
    ...g,
    // Primary first, then a fixed order, so a refetch that changed nothing
    // yields an equal array and TanStack keeps the row's object.
    platforms: (byGame.get(g.id) ?? []).sort((a, b) =>
      Number(b.is_primary_variant) - Number(a.is_primary_variant) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  }))
}

// PostgREST caps a single response at 1000 rows and answers a request whose URL
// is too long with a plain 400. Both limits were invisible while this library
// was RP5-sized (~321 games) and both broke the moment the real ES-DE import
// landed 1225 — see the two helpers below. Neither is a Supabase quirk to work
// around cleverly; they are ordinary limits any client this size has to respect.
const PAGE_SIZE = 1000
// 200 uuids ≈ 7.4 KB of query string, comfortably inside every gateway limit;
// 1000 ≈ 37 KB, which is a measured 400 Bad Request.
const IN_CHUNK = 200

/**
 * Reads every row of a query, a page at a time, instead of silently keeping
 * whichever 1000 rows came back first.
 *
 * `expectRows` is how many rows the last read of the same list brought (0 = not
 * known): the pages that many rows need go out together instead of one after
 * the other — a library of 1,200 games was two round trips for its games and
 * two for its platform rows. The loop still follows a list that grew, and a
 * short page ends the read exactly as before, so the rows are the same.
 *
 * `hardCap` only exists so a server that never reports a short page cannot spin
 * forever; it is far above any real library size and hitting it is a bug, not a
 * limit to raise casually.
 *
 * Every caller orders by something that ends in `id`: without a TOTAL order
 * Postgres may return rows in a different order for each page's request, so a
 * row can land on two pages or on none once a read passes 1000 rows.
 */
export async function fetchAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  expectRows = 0,
  hardCap = 50_000,
): Promise<T[]> {
  const out: T[] = []
  /** One page's answer into `out`; true when it was the last page. */
  const take = ({ data, error }: { data: T[] | null; error: unknown }): boolean => {
    if (error) { if (isMissingTable(error)) return true; throw error }
    const rows = data ?? []
    out.push(...rows)
    return rows.length < PAGE_SIZE
  }
  let from = 0
  // The pages the one-by-one loop would ask for: every full page, and the one that says "no more".
  const together = Math.min(Math.floor(Math.max(0, expectRows) / PAGE_SIZE) + 1, hardCap / PAGE_SIZE)
  if (together > 1) {
    const answers = await Promise.all(Array.from({ length: together }, (_, i) => page(i * PAGE_SIZE, (i + 1) * PAGE_SIZE - 1)))
    for (const answer of answers) {
      from += PAGE_SIZE
      // A short page is the end: what a later page brought (the list shrank between the requests) is not read.
      if (take(answer)) return out
    }
  }
  for (; from < hardCap; from += PAGE_SIZE) {
    if (take(await page(from, from + PAGE_SIZE - 1))) break
  }
  return out
}

// ─── List columns ────────────────────────────────────────────────────────────
// List reads name their columns (api/gameColumns.ts): everything a list, a
// filter, a sort, a count or Analytics reads, the description and storyline as their
// first character, and never the heavy blobs (`games.provider_data`, 099;
// `game_platforms.esde_source`, 100). Before a migration adds one of these
// columns the named list 42703s, and `withListColumns` retries without it.
// `fetchGameDetail` keeps `*`: one row, and the record modal may want it all.

/** The database (or PostgREST) refused the cut of a long text — never seen, and not testable off the real backend. */
function isCastRefused(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code
  return code === 'PGRST100' || code === '42846' || code === '42704' || code === '42601'
}

/** Runs a list read with the named columns. When the database is older than
 *  one of them, that column is dropped and the read retried — `*` only as the
 *  last resort, since it also pulls the heavy provider/ES-DE blobs for every
 *  row. */
export async function withListColumns<T>(columns: string, read: (columns: string) => Promise<T>): Promise<T> {
  let cols = columns
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      return await read(cols)
    } catch (e) {
      const list = cols.split(', ')
      // The cut refused: the texts whole, as every list read them until 24.12.2026 — slower, nothing lost.
      if (isCastRefused(e) && cols.includes(TEXT_START_CAST)) { cols = list.map(columnName).join(', '); continue }
      if (!isMissingColumn(e)) throw e
      const msg = (e as { message?: string }).message ?? ''
      const missing = /column\s+(?:"?\w+"?\.)?"?(\w+)"?\s+does not exist/i.exec(msg)?.[1]
        ?? /Could not find the '(\w+)' column/i.exec(msg)?.[1]
      if (!missing || !list.some(c => columnName(c) === missing)) break
      const group = COLUMN_GROUPS.find(g => g.includes(missing)) ?? [missing]
      cols = list.filter(c => !group.includes(columnName(c))).join(', ')
    }
  }
  return read('*')
}

/** Every platform row this user owns — RLS already scopes it, so no filter. */
export async function fetchAllPlatformRows(expectRows = 0): Promise<GamePlatform[]> {
  return withListColumns(PLATFORM_LIST_COLUMNS, cols => fetchAllPages<GamePlatform>((from, to) =>
    supabase.from('game_platforms').select(cols).order('id', { ascending: true }).range(from, to).overrideTypes<GamePlatform[], { merge: false }>(), expectRows))
}

/**
 * Platform rows for a SUBSET of games. Chunked: a single `.in()` carrying every
 * id is what made the whole Library page render as "your library is empty" —
 * the request 400s, the error is not a missing-table error so it propagates,
 * and the page had no error state to show it in.
 */
export async function fetchAllPlatformsFor(gameIds: string[]): Promise<GamePlatform[]> {
  if (gameIds.length === 0) return []
  const chunks: string[][] = []
  for (let i = 0; i < gameIds.length; i += IN_CHUNK) chunks.push(gameIds.slice(i, i + IN_CHUNK))
  return withListColumns(PLATFORM_LIST_COLUMNS, async cols => {
    const results = await Promise.all(chunks.map(async chunk => {
      const { data, error } = await supabase.from('game_platforms').select(cols).in('game_id', chunk)
        .overrideTypes<GamePlatform[], { merge: false }>()
      if (error) { if (isMissingTable(error)) return []; throw error }
      return data ?? []
    }))
    return results.flat()
  })
}
