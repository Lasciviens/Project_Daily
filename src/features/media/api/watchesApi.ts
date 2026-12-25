import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import { middayIso } from '../watchedWhen'

// Every watch keeps its own date (migration 149): one media_watches row per
// watch of an episode or a movie. The cache columns (user_tv_episodes /
// user_movie_entries watched_at + repeat_count) follow by trigger, and every
// change reaches Trakt as that one play (the outbox triggers).

/** The columns a watch list reads (embedded in the episode / movie rows). */
export const WATCH_COLUMNS = 'id, watched_at, trakt_history_id, source, created_at'

/** Before migration 149 (no table, no relationship to embed): read without the watches. */
export const isBefore149 = (e: { code?: string } | null | undefined) =>
  ['PGRST200', 'PGRST205', '42P01', '42703', 'PGRST204'].includes(String(e?.code ?? ''))

export const NEEDS_149 = 'Each watch with its own date needs migration 149 (media_watches) — it is not applied yet'
/** A date change needs the watch it moves: before 149 it would have re-sent every play to Trakt at the new date. */
export const NEEDS_149_DATES = 'Changing a watched date needs migration 149 (each watch with its own date) — it is not applied yet, so nothing was changed'

/** A yyyy-MM-dd day (midday local), an exact ISO timestamp, or null (a movie's unknown date). The database stores a
 *  watch at its whole minute (migration 241), so the lists — which read it back after each write — show what was stored. */
const toIso = (v: string | null) => (v == null ? null : v.length === 10 ? middayIso(v) : v)

/** What a watch belongs to: an episode (show + season + episode) or a movie's library entry. */
export type WatchTarget =
  | { kind: 'episode'; tvSeriesId: string; season: number; episode: number }
  | { kind: 'movie'; movieEntryId: string }

function targetColumns(t: WatchTarget) {
  return t.kind === 'movie'
    ? { kind: 'movie' as const, movie_entry_id: t.movieEntryId }
    : { kind: 'episode' as const, tv_series_id: t.tvSeriesId, season_number: t.season, episode_number: t.episode }
}

/**
 * New watches, each at its own time. An episode with no watch yet becomes
 * watched (the database creates its row), a Wishlist movie Completed.
 */
export async function addWatches(items: { target: WatchTarget; at: string | null }[]): Promise<number> {
  if (items.length === 0) return 0
  const user = await requireUser()
  const rows = items.map(i => ({ user_id: user.id, ...targetColumns(i.target), watched_at: toIso(i.at) }))
  for (let i = 0; i < rows.length; i += 500) {
    // Movie and episode rows carry different columns: the missing ones are NULL.
    const { error } = await supabase.from('media_watches').insert(rows.slice(i, i + 500))
    if (error && isBefore149(error)) throw new Error(NEEDS_149)
    if (error) throw error
  }
  return rows.length
}

/**
 * New dates for chosen watches (each its own). On Trakt only that play is
 * removed and added at the new date. One upsert per 500: the database keeps
 * each watch's item, so a row can't move to another episode or movie.
 */
export async function setWatchDates(items: { id: string; target: WatchTarget; at: string | null }[]): Promise<number> {
  if (items.length === 0) return 0
  const user = await requireUser()
  const rows = items.map(i => ({ id: i.id, user_id: user.id, ...targetColumns(i.target), watched_at: toIso(i.at) }))
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from('media_watches').upsert(rows.slice(i, i + 500), { onConflict: 'id' })
    if (error && isBefore149(error)) throw new Error(NEEDS_149)
    if (error) throw error
  }
  return rows.length
}

/** What starting a rewatch did (migration 161's app_start_rewatch). */
export interface RewatchStart {
  round: number
  /** Where the round counts from (ISO). */
  startedAt: string
  /** The round began at an earlier watch of the first episode (a pass already under way), not now. */
  pickedUp: boolean
}

/** Before migration 161 the function is missing. */
export const isBefore161 = (e: { code?: string } | null | undefined) => ['PGRST202', '42883'].includes(String(e?.code ?? ''))

/**
 * Watch a title again: Watching + the round the database plans — one more than
 * its fewest watches, counted from now, or from an earlier rewatch of the
 * first episode when a new pass is already under way. No watch changes.
 */
export async function startRewatch(kind: 'movie' | 'tv', entryId: string): Promise<RewatchStart> {
  const { data, error } = await supabase.rpc('app_start_rewatch', { p_kind: kind, p_entry: entryId })
  if (error) throw error
  const row = data as { round?: unknown; started_at?: unknown; picked_up?: unknown } | null
  if (typeof row?.round !== 'number' || typeof row.started_at !== 'string') throw new Error('Starting a rewatch gave no answer back')
  return { round: row.round, startedAt: row.started_at, pickedUp: row.picked_up === true }
}

/** One dated watch in a range: what it was (a film, or a show's episode by season and number), its TMDB id (what
 *  the media popup opens) and its own moment. */
export interface RangeWatch {
  kind: 'movie' | 'episode'
  at: string
  title: string | null
  tmdbId: number | null
  season: number | null
  episode: number | null
}

type Titled = { title: string | null; tmdb_id: number | null } | null
type CachedWatchRow = { watched_at: string | null; repeat_count: number | null; watches: { id: string }[] | null }
/** Every page of a ranged read (PostgREST answers at most 1,000 rows a request), in one total order. */
async function pages<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw error
    const got = (data ?? []) as T[]
    rows.push(...got)
    if (got.length < 1000) return rows
  }
}

/**
 * Every dated watch from `fromIso` to `toIso` (both in: the local days' bounds, workoutDates.localDayBoundsIso) — the month calendar's Media line, counted as the
 * year review counts them (yearReview.watchesBetween), without reading the library: the watches in the range
 * (media_watches' (user_id, watched_at) index), plus the films and episodes whose date is in the range and that have
 * no watch rows (a Watching or Dropped film keeps only its date; plays = 1 + repeat_count at that date). Narrow
 * columns: each film's and show's title and TMDB id, an episode's season and number (owner, 11.12.2026: "write the
 * name there with emoji. if its a series; then show series name and S2E11 like this.") — never TMDB's answer
 * (metadata_json).
 */
export async function fetchWatchesInRange(fromIso: string, toIso: string): Promise<RangeWatch[]> {
  const [watches, films, episodes] = await Promise.all([
    pages<{ kind: 'movie' | 'episode'; watched_at: string; season_number: number | null; episode_number: number | null; movie: { movie: Titled } | null; tv_series: Titled }>((from, to) => supabase.from('media_watches')
      .select('kind, watched_at, season_number, episode_number, movie:user_movie_entries(movie:movies(title, tmdb_id)), tv_series(title, tmdb_id)').gte('watched_at', fromIso).lte('watched_at', toIso)
      .order('watched_at', { ascending: true }).order('id', { ascending: true }).range(from, to)),
    pages<CachedWatchRow & { movie: Titled }>((from, to) => supabase.from('user_movie_entries')
      .select('watched_at, repeat_count, watches:media_watches(id), movie:movies(title, tmdb_id)').gte('watched_at', fromIso).lte('watched_at', toIso)
      .in('status', ['completed', 'watching', 'dropped']).order('id', { ascending: true }).range(from, to)),
    pages<CachedWatchRow & { season_number: number | null; episode_number: number | null; tv_series: Titled }>((from, to) => supabase.from('user_tv_episodes')
      .select('watched_at, repeat_count, season_number, episode_number, watches:media_watches(id), tv_series(title, tmdb_id)').gte('watched_at', fromIso).lte('watched_at', toIso)
      .order('id', { ascending: true }).range(from, to)),
  ])
  // A title from the database is input: a string or nothing, a TMDB id a whole number or nothing.
  const titleOf = (t: Titled | undefined) => (typeof t?.title === 'string' && t.title.trim() ? t.title : null)
  const idOf = (t: Titled | undefined) => (Number.isInteger(t?.tmdb_id) ? t!.tmdb_id : null)
  const num = (n: unknown) => (Number.isInteger(n) ? (n as number) : null)
  const unwatched = <R extends CachedWatchRow>(rows: R[], kind: RangeWatch['kind'], what: (r: R) => Omit<RangeWatch, 'kind' | 'at'>): RangeWatch[] => rows
    .filter(r => r.watched_at && !(r.watches?.length))
    .flatMap(r => Array.from({ length: 1 + Math.max(0, r.repeat_count ?? 0) }, () => ({ kind, at: r.watched_at!, ...what(r) })))
  return [
    ...watches.filter(w => w.watched_at && (w.kind === 'movie' || w.kind === 'episode')).map((w): RangeWatch => {
      const t = w.kind === 'movie' ? w.movie?.movie : w.tv_series
      return { kind: w.kind, at: w.watched_at, title: titleOf(t), tmdbId: idOf(t), season: w.kind === 'episode' ? num(w.season_number) : null, episode: w.kind === 'episode' ? num(w.episode_number) : null }
    }),
    ...unwatched(films, 'movie', r => ({ title: titleOf(r.movie), tmdbId: idOf(r.movie), season: null, episode: null })),
    ...unwatched(episodes, 'episode', r => ({ title: titleOf(r.tv_series), tmdbId: idOf(r.tv_series), season: num(r.season_number), episode: num(r.episode_number) })),
  ]
}

/** The watches of library films, by their entries: before and after several are changed at once. */
export async function fetchMovieWatches(entryIds: readonly string[]): Promise<Map<string, { id: string; watched_at: string | null; trakt_history_id: number | null; source: 'app' | 'trakt' | 'backfill'; created_at: string }[]>> {
  const out: Awaited<ReturnType<typeof fetchMovieWatches>> = new Map(entryIds.map(id => [id, []]))
  for (let i = 0; i < entryIds.length; i += 100) {
    const ids = entryIds.slice(i, i + 100)
    const rows = await pages<{ movie_entry_id: string; id: string; watched_at: string | null; trakt_history_id: number | null; source: 'app' | 'trakt' | 'backfill'; created_at: string }>((from, to) => supabase.from('media_watches')
      .select(`movie_entry_id, ${WATCH_COLUMNS}`).in('movie_entry_id', ids).order('id', { ascending: true }).range(from, to))
    for (const { movie_entry_id, ...w } of rows) out.get(movie_entry_id)?.push(w)
  }
  return out
}
