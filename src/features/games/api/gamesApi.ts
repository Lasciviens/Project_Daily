import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import { shouldAutoMarkPlaying } from '../gameStats'
import { providerUpdateFields, type ProviderExistingRow } from './providerImportRules'
import { statusPatch } from './gameCachePatch'
import { GAME_TEXT_COLUMNS, textsOf } from './gameColumns'
import { NOT_MIGRATED, attachPlatforms, fetchAllPages, isMissingColumn, isMissingTable, withListColumns } from './gameRows'
import type {
  Game, GamePlatform, GameRecord, GameTexts, PlayStatus,
  CreateGameInput, GamePatch, GamePlatformInput, GameLibrary,
} from '../types'
import type { PlayStatRow } from '../gameStats'

// The Games page's own reads (one game's record, an opened game's texts) and every write. The library's lists and
// the small reads other pages show are in gameReadsApi.ts, with the helpers every read shares in gameRows.ts, so
// Home, Daily, the Diary and the plan popup's game search don't download this file.

// ─── Reads ───────────────────────────────────────────────────────────────────

/** One game, every column; null when it is not in the library (any more). */
export async function fetchGameDetail(id: string): Promise<GameRecord | null> {
  const { data: game, error } = await supabase.from('games').select('*').eq('id', id).maybeSingle()
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
  if (!game) return null
  const { data: platforms, error: pErr } = await supabase.from('game_platforms').select('*').eq('game_id', id)
  if (pErr) throw isMissingTable(pErr) ? new Error(NOT_MIGRATED) : pErr
  return attachPlatforms([game as Omit<GameRecord, 'platforms'>], platforms ?? [])[0]
}

/**
 * An opened game's long texts, whole — the description and the storyline a
 * list holds only the first character of. One small row; a game deleted
 * meanwhile answers "none".
 */
export async function fetchGameTexts(id: string, signal?: AbortSignal): Promise<GameTexts> {
  return withListColumns(GAME_TEXT_COLUMNS, async cols => {
    const q = supabase.from('games').select(cols).eq('id', id)
    const { data, error } = await (signal ? q.abortSignal(signal) : q).maybeSingle().overrideTypes<Partial<GameTexts> | null, { merge: false }>()
    if (error) { if (isMissingTable(error)) return textsOf(null); throw error }
    return textsOf(data)
  })
}

/**
 * The long texts of several games in ONE request (the read-ahead of the games on screen), by game id — each in
 * the shape `fetchGameTexts` gives. A game that is gone is simply not in the answer.
 */
export async function fetchGameTextsFor(ids: readonly string[], signal?: AbortSignal): Promise<Map<string, GameTexts>> {
  if (!ids.length) return new Map()
  return withListColumns(GAME_TEXT_COLUMNS, async cols => {
    const q = supabase.from('games').select(cols).in('id', ids)
    const { data, error } = await (signal ? q.abortSignal(signal) : q).overrideTypes<(Partial<GameTexts> & { id: string })[], { merge: false }>()
    if (error) { if (isMissingTable(error)) return new Map(); throw error }
    return new Map((data ?? []).map(row => [row.id, textsOf(row)]))
  })
}

// ─── Writes — games ──────────────────────────────────────────────────────────

export async function createGame(input: CreateGameInput): Promise<Game> {
  const user = await requireUser()
  const { system, emulator, ...gameFields } = input
  const { data: game, error } = await supabase
    .from('games')
    .insert({
      user_id:           user.id,
      title:             gameFields.title,
      release_year:      gameFields.release_year ?? null,
      publisher:         gameFields.publisher ?? null,
      developer:         gameFields.developer ?? null,
      description:       gameFields.description ?? null,
      storyline:         gameFields.storyline ?? null,
      genres:            gameFields.genres ?? null,
      series_name:       gameFields.series_name ?? null,
      play_status:       gameFields.play_status ?? 'backlog',
      // Added as Playing or Completed: stamp the date the quick switch would
      // (setPlayStatus) — a manual add has no provider session to use instead.
      ...(gameFields.play_status === 'playing' && { started_at: new Date().toISOString() }),
      ...(gameFields.play_status === 'completed' && { finished_at: new Date().toISOString() }),
      tier:              gameFields.tier ?? null,
      rating:            gameFields.rating ?? null,
      is_coop:           gameFields.is_coop ?? false,
      is_iconic:         gameFields.is_iconic ?? false,
      play_notes:        gameFields.play_notes ?? null,
      primary_cover_url: gameFields.primary_cover_url ?? null,
      age_rating:        gameFields.age_rating ?? null,
      players:           gameFields.players ?? null,
      modes:             gameFields.modes ?? null,
      screenshot_url:    gameFields.screenshot_url ?? null,
      fanart_url:        gameFields.fanart_url ?? null,
      external_source:   'manual',
    })
    .select()
    .single()
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error

  let platforms: GamePlatform[] = []
  if (system) {
    const { data: platform, error: pErr } = await supabase
      .from('game_platforms')
      .insert({ user_id: user.id, game_id: game.id, system, emulator: emulator ?? null, is_primary_variant: true, external_source: 'manual' })
      .select()
      .single()
    if (pErr) throw isMissingTable(pErr) ? new Error(NOT_MIGRATED) : pErr
    platforms = [platform]
  }
  return { ...game, platforms }
}

export async function updateGame(id: string, patch: GamePatch): Promise<void> {
  const { error } = await supabase.from('games').update(patch).eq('id', id)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
}

// The "quick switch" action — a one-tap status change, unlike the generic
// edit form's status dropdown (which never touches these dates itself, so a
// deliberate bulk edit can't accidentally backdate a playthrough). Reads the
// row's own started_at/finished_at first and only ever fills whichever one
// is still NULL — an already-set date (auto or manual) is never overwritten,
// matching Media's own "stamp once" convention for started_at/finished_at.
export async function setPlayStatus(id: string, status: PlayStatus): Promise<void> {
  const { data: current, error: readErr } = await supabase
    .from('games').select('id, title, library, started_at, finished_at, last_played_at, esde_last_played').eq('id', id).single()
  if (readErr) throw isMissingTable(readErr) ? new Error(NOT_MIGRATED) : readErr

  // The day you FINISHED it, not the day you pressed the button. For an
  // imported Steam/PSN library those are wildly different: marking fifty old
  // games completed in one sitting used to stamp today on every one of them,
  // collapsing years of play history onto one afternoon. The provider's own
  // last session is the honest answer; now() is only the fallback for a game
  // no provider ever reported a session for (a manual add). Read through
  // playStatsOf: for a retro row `last_played_at` is migration 096's frozen
  // backfill and ES-DE's own date is the live one. `statusPatch` is shared
  // with the optimistic cache patch, so the page shows what is written.
  const patch = statusPatch(current as PlayStatRow | null, status, new Date().toISOString()) as GamePatch

  const { error } = await supabase.from('games').update(patch).eq('id', id)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
}

// Add game to end of queue (assigns next sequential play_order). Returns the
// position written, so the caller can correct its optimistic guess.
export async function addToQueue(id: string): Promise<number> {
  const { data, error: readErr } = await supabase
    .from('games').select('play_order').not('play_order', 'is', null).order('play_order', { ascending: false }).limit(1)
  // A failed read must not look like an empty queue (it would write #1 over an existing #1).
  if (readErr) throw isMissingTable(readErr) ? new Error(NOT_MIGRATED) : readErr
  const maxOrder = (data?.[0]?.play_order as number | undefined) ?? 0
  const { error } = await supabase.from('games').update({ play_order: maxOrder + 1 }).eq('id', id)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
  return maxOrder + 1
}

export async function removeFromQueue(id: string): Promise<void> {
  const { error } = await supabase.from('games').update({ play_order: null }).eq('id', id)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
}

/** Takes several games out of the Play Queue in one write. */
export async function removeManyFromQueue(ids: string[]): Promise<void> {
  if (!ids.length) return
  const { error } = await supabase.from('games').update({ play_order: null }).in('id', ids)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
}

export async function reorderQueue(updates: { id: string; play_order: number }[]): Promise<void> {
  const results = await Promise.all(updates.map(({ id, play_order }) => supabase.from('games').update({ play_order }).eq('id', id)))
  const failed = results.find(r => r.error)
  if (failed?.error) throw isMissingTable(failed.error) ? new Error(NOT_MIGRATED) : failed.error
}

// ─── Writes — game_platforms ─────────────────────────────────────────────────

export async function addPlatform(gameId: string, input: GamePlatformInput): Promise<GamePlatform> {
  const user = await requireUser()
  // A newly-added platform never silently steals primary status from an
  // existing one — set_primary_variant is the only path that flips it.
  const { data, error } = await supabase
    .from('game_platforms')
    .insert({ user_id: user.id, game_id: gameId, ...input, is_primary_variant: false, external_source: 'manual' })
    .select()
    .single()
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
  return data
}

export async function updatePlatform(id: string, patch: Partial<GamePlatformInput>): Promise<void> {
  const { error } = await supabase.from('game_platforms').update(patch).eq('id', id)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
}

// Flips exactly one platform to primary and every sibling row for the same
// game to false FIRST — the partial unique index (migration 089) would
// otherwise reject a second `true` row mid-transition.
export async function setPrimaryVariant(gameId: string, platformId: string): Promise<void> {
  const { error: clearErr } = await supabase.from('game_platforms').update({ is_primary_variant: false }).eq('game_id', gameId)
  if (clearErr) throw isMissingTable(clearErr) ? new Error(NOT_MIGRATED) : clearErr
  const { error } = await supabase.from('game_platforms').update({ is_primary_variant: true }).eq('id', platformId)
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
}

// ─── Provider import (migration 096) ─────────────────────────────────────────

/** One provider game, already normalised to this table's own shape. */
export type ProviderGameInput = {
  external_ref: string
  title: string
  play_seconds?: number | null
  play_count?: number | null
  last_played_at?: string | null
  primary_cover_url?: string | null
  release_year?: number | null
  genres?: string[] | null
  /** Migration 105 — the provider's own classification (PlayStation `category`). */
  provider_kind?: string | null
  /** Migration 105 — the provider's first-played timestamp (PlayStation). */
  first_played_at?: string | null
}

/** Columns only migration 105 has; dropped (and retried) against an older database. */
const PROVIDER_105_COLUMNS = ['provider_kind', 'first_played_at'] as const

/**
 * Bring a provider's owned/played list into `games` so those titles can be
 * tiered, rated, completed and counted like any other.
 *
 * Re-running is safe and is the normal case: an existing row (matched on
 * `(library, external_ref)`) is updated, not duplicated. On an existing row
 * the provider's play figures are refreshed, while title, cover, genres and
 * year are only filled when empty (`providerUpdateFields`) — never
 * `play_status`, `tier`, `rating` or notes, which are the user's and which a
 * re-import must never reset. (The same rule `esde-sync` follows.)
 */
export async function importProviderGames(
  library: Exclude<GameLibrary, 'retro'>,
  source: 'steam' | 'psn',
  games: ProviderGameInput[],
): Promise<{ imported: number; updated: number; promoted: number }> {
  if (!games.length) return { imported: 0, updated: 0, promoted: 0 }
  const user = await requireUser()
  const now = new Date().toISOString()

  // Read what is already here FIRST, then split into inserts and updates.
  //
  // Not an `upsert(..., { onConflict: 'user_id,library,external_ref' })`: that
  // index is PARTIAL (`WHERE external_ref IS NOT NULL AND library <> 'retro'`,
  // migration 096) and Postgres cannot infer a partial index from a column
  // list alone — it needs the index predicate repeated in the ON CONFLICT
  // clause, which PostgREST has no way to express. The result is a flat
  // "there is no unique or exclusion constraint matching the ON CONFLICT
  // specification". Making the index total instead would be worse: a retro
  // row's `external_ref` is a ScreenScraper id that two different games can
  // legitimately share, so a scrape write would start failing.
  type Existing = ProviderExistingRow & { id: string; external_ref: string | null; play_status: string }
  let existing: Existing[]
  try {
    existing = await fetchAllPages<Existing>((from, to) =>
      supabase.from('games')
        .select('id, external_ref, play_status, title, primary_cover_url, genres, release_year, play_seconds, play_count, last_played_at')
        .eq('library', library).order('id', { ascending: true }).range(from, to))
  } catch (e) {
    throw isMissingTable(e) || isMissingColumn(e)
      ? new Error('Importing Steam/PlayStation games needs migration 096 — apply it first.')
      : e
  }
  const byRefExisting = new Map(existing.filter(r => r.external_ref).map(r => [r.external_ref as string, r]))

  // Only the PROVIDER's own facts. play_status, tier, rating and notes are the
  // user's and are never in this payload, so a re-import cannot reset them.
  const payload = (g: ProviderGameInput) => ({
    user_id: user.id,
    library,
    external_source: source,
    external_ref: g.external_ref,
    title: g.title,
    play_seconds: g.play_seconds ?? null,
    play_count: g.play_count ?? null,
    last_played_at: g.last_played_at ?? null,
    primary_cover_url: g.primary_cover_url ?? null,
    release_year: g.release_year ?? null,
    genres: g.genres ?? null,
    // The provider's own facts: refreshed on every import, never user-edited.
    provider_kind: g.provider_kind ?? null,
    first_played_at: g.first_played_at ?? null,
    synced_at: now,
  })

  // A provider can list the same id twice (PSN has been seen to, across
  // regional SKUs); the last one wins rather than the insert failing.
  const byRef = new Map(games.map(g => [g.external_ref, g]))
  const incoming = [...byRef.values()]

  const toInsert = incoming.filter(g => !byRefExisting.has(g.external_ref)).map(g => ({
    ...payload(g),
    // A game arriving with real hours behind it was never a backlog entry.
    // Every row carries play_status: PostgREST sends one column set for a
    // batch and fills a key missing from one row with NULL (NOT NULL column).
    play_status: shouldAutoMarkPlaying('backlog', g.play_seconds) ? 'playing' : 'backlog',
  }))

  let promoted = 0
  const toUpdate = incoming.filter(g => byRefExisting.has(g.external_ref)).map(g => {
    const row = byRefExisting.get(g.external_ref)!
    // Promote a backlog row that has since crossed the threshold — and ONLY a
    // backlog row. Every other status is something the user said.
    const promote = shouldAutoMarkPlaying(row.play_status, g.play_seconds)
    if (promote) promoted++
    // play_status on every row, for the same batch-column reason as above.
    return { id: row.id, ...payload(g), ...providerUpdateFields(row, g), play_status: promote ? 'playing' : row.play_status }
  })

  const fail = (e: unknown) => {
    throw isMissingTable(e) || isMissingColumn(e)
      ? new Error('Importing Steam/PlayStation games needs migration 096 — apply it first.')
      : e
  }

  // Before migration 105 the two provider-fact columns do not exist: the
  // first write that says so switches every later chunk to rows without them.
  let has105 = true
  const strip = <R extends Record<string, unknown>>(rows: R[]) =>
    has105 ? rows : rows.map(r => { const c = { ...r }; for (const k of PROVIDER_105_COLUMNS) delete c[k]; return c })
  const write = async (run: (rows: Record<string, unknown>[]) => PromiseLike<{ error: unknown }>, rows: Record<string, unknown>[]) => {
    let { error } = await run(strip(rows))
    if (error && has105 && isMissingColumn(error)) {
      has105 = false
      ;({ error } = await run(strip(rows)))
    }
    if (error) fail(error)
  }

  // Chunked for the same URL/payload-size reason the reads are.
  for (let i = 0; i < toInsert.length; i += 200) {
    await write(rows => supabase.from('games').insert(rows), toInsert.slice(i, i + 200))
  }
  for (let i = 0; i < toUpdate.length; i += 200) {
    // Conflict on the PRIMARY KEY, which is always inferable — these rows
    // carry the id read above, so this is an update in upsert's clothing.
    await write(rows => supabase.from('games').upsert(rows), toUpdate.slice(i, i + 200))
  }

  return { imported: toInsert.length, updated: toUpdate.length, promoted }
}

/**
 * Which provider ids this library already holds.
 *
 * The import button used to offer "add all 320" every time, whether or not
 * they were already in — so the one thing it should say (what is NEW) was the
 * one thing it did not.
 */
export async function fetchProviderRefs(library: GameLibrary): Promise<Set<string>> {
  try {
    const rows = await fetchAllPages<{ external_ref: string | null }>((from, to) =>
      supabase.from('games').select('external_ref').eq('library', library).order('id', { ascending: true }).range(from, to))
    return new Set(rows.map(r => r.external_ref).filter(Boolean) as string[])
  } catch (e) {
    if (isMissingColumn(e) || isMissingTable(e)) return new Set()
    throw e
  }
}
