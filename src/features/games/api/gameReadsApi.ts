import { supabase } from '../../../integrations/supabase/client'
import { GAME_LIST_COLUMNS } from './gameColumns'
import { attachPlatforms, fetchAllPages, fetchAllPlatformRows, fetchAllPlatformsFor, isMissingColumn, isMissingTable, withListColumns } from './gameRows'
import type { Game, GameLibrary, QueueGame } from '../types'
import type { StatsRow } from '../gameStats'

// The library's reads that more than the Games page uses: its lists (the retro library, Steam, PlayStation — the
// plan popup's game search reads them too) and the three small reads other pages show (Home's Games widget,
// Daily's card, the Diary's day: the totals' raw rows, the play queue, the game played last). On their own so
// those pages' first download holds these and the shared read helpers (gameRows.ts), not the Games page's writes.

/**
 * The RETRO library only (migration 096's `library` discriminator). Steam and
 * PlayStation rows live in the same table — they share every personal column
 * that matters — but the Retro Games tab is a view of one console library, not
 * of everything.
 *
 * Pre-096 the column does not exist, so the filter would 42703 the whole page.
 * It retries unscoped in that case: every row IS retro before the migration.
 */
export async function fetchAllGames(last?: readonly Game[]): Promise<Game[]> {
  // The two reads do not depend on each other, so they run side by side.
  // Every game is wanted here, so the platform table is read whole rather
  // than asking for 1225 ids by name. `last` is what this read brought the
  // time before (the cached list): its sizes say how many pages go out at once.
  const lastPlatforms = last?.reduce((n, g) => n + (g.platforms?.length ?? 0), 0) ?? 0
  const [rows, platforms] = await Promise.all([fetchRetroGameRows(last?.length ?? 0), fetchAllPlatformRows(lastPlatforms)])
  return attachPlatforms(rows, platforms)
}

async function fetchRetroGameRows(expectRows: number): Promise<Omit<Game, 'platforms'>[]> {
  const read = (cols: string, scoped: boolean) => fetchAllPages<Omit<Game, 'platforms'>>((from, to) => {
    const q = supabase.from('games').select(cols)
    return (scoped ? q.eq('library', 'retro') : q).order('title', { ascending: true }).order('id', { ascending: true }).range(from, to)
      .overrideTypes<Omit<Game, 'platforms'>[], { merge: false }>()
  }, expectRows)
  try {
    return await withListColumns(GAME_LIST_COLUMNS, cols => read(cols, true))
  } catch (e) {
    if (!isMissingColumn(e)) throw e
    // Pre-096: no `library` column to filter on, and every row IS retro.
    return read('*', false)
  }
}

/**
 * Raw rows for Home's Games widget, across EVERY library — retro, Steam and
 * PlayStation together (migration 096). The widget totals them itself
 * (`gameStats.ts::computeGameStats`), so this deliberately aggregates nothing.
 */
export async function fetchGameStats(): Promise<{ rows: StatsRow[]; platforms: { game_id: string; system: string; is_primary_variant?: boolean }[] }> {
  // Paginated for the same reason as fetchAllGames: capped at one page, every
  // total would silently stop counting at 1000.
  const COLUMNS = 'id, title, play_status, is_iconic, is_coop, needs_review, rating, esde_playcount, esde_playtime_seconds, esde_last_played'
  const WITH_096 = `${COLUMNS}, library, play_seconds, play_count, last_played_at`

  let rows: StatsRow[]
  try {
    rows = await fetchAllPages<StatsRow>((from, to) => supabase.from('games').select(WITH_096).order('id', { ascending: true }).range(from, to))
  } catch (e) {
    // Pre-096 the three neutral columns and `library` do not exist yet; the
    // ES-DE figures are then the only ones there are, and every row is retro.
    if (!isMissingColumn(e)) throw e
    rows = await fetchAllPages<StatsRow>((from, to) => supabase.from('games').select(COLUMNS).order('id', { ascending: true }).range(from, to))
  }
  // is_primary_variant decides which platform a game counts under (left-out platforms, migration 133).
  const platforms = await fetchAllPages<{ game_id: string; system: string; is_primary_variant?: boolean }>((from, to) =>
    supabase.from('game_platforms').select('game_id, system, is_primary_variant').order('id', { ascending: true }).range(from, to))
  return { rows, platforms }
}

export async function fetchPlayQueue(): Promise<QueueGame[]> {
  const rows = await withListColumns(GAME_LIST_COLUMNS, async cols => {
    const { data, error } = await supabase
      // Hidden games keep their play_order but take no place (the page's queue
      // rule); ties number the same way everywhere (play order, title, id).
      .from('games').select(cols).not('play_order', 'is', null).neq('play_status', 'hidden')
      .order('play_order', { ascending: true }).order('title', { ascending: true }).order('id', { ascending: true })
      .overrideTypes<Omit<Game, 'platforms'>[], { merge: false }>()
    if (error) { if (isMissingTable(error)) return []; throw error }
    return data ?? []
  })
  const platforms = await fetchAllPlatformsFor(rows.map(g => g.id))
  return attachPlatforms(rows, platforms) as QueueGame[]
}

/** The game played last up to the end of `day` — any library, whichever
 *  provider reported it (last_played_at, 096), never a hidden one (a launcher
 *  or a tool, like the queue) — or null. One row, never the whole library. */
export async function fetchLastPlayed(day: string): Promise<{ title: string; last_played_at: string } | null> {
  const end = new Date(`${day}T23:59:59.999`).toISOString()
  const { data, error } = await supabase.from('games').select('title, last_played_at')
    .not('last_played_at', 'is', null).lte('last_played_at', end).neq('play_status', 'hidden')
    .order('last_played_at', { ascending: false }).limit(1).maybeSingle()
  if (error) {
    if (isMissingColumn(error) || isMissingTable(error)) return null
    throw error
  }
  return data as { title: string; last_played_at: string } | null
}

/** Every game in one provider library, newest-played first. */
export async function fetchLibraryGames(library: GameLibrary, last?: readonly Game[]): Promise<Game[]> {
  try {
    const rows = await withListColumns(GAME_LIST_COLUMNS, cols => fetchAllPages<Omit<Game, 'platforms'>>((from, to) =>
      supabase.from('games').select(cols).eq('library', library)
        .order('last_played_at', { ascending: false, nullsFirst: false }).order('id', { ascending: true }).range(from, to)
        .overrideTypes<Omit<Game, 'platforms'>[], { merge: false }>(), last?.length ?? 0))
    return attachPlatforms(rows, [])
  } catch (e) {
    if (isMissingColumn(e)) return []
    throw e
  }
}
