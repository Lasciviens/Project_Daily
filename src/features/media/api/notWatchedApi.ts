import type { MediaStatus, UserMovieEntry, UserTVEntry } from '../types'
import { missingDates } from '../watches'
import { updateMovieEntry } from './moviesApi'
import { fetchMovieWatches } from './movieWatchesApi'
import { updateTVEntry } from './tvApi'
import { addWatches } from './watchesApi'

/** A title's own columns as they stood before a change of its status; the round only when it had one. */
export interface StatusBefore {
  status: MediaStatus
  rewatch_round?: number | null; rewatch_started_at?: string | null
  started_at?: string | null; finished_at?: string | null; watched_at?: string | null
}
export const roundBefore = (e: Pick<UserMovieEntry | UserTVEntry, 'rewatch_round' | 'rewatch_started_at'>) => (e.rewatch_round != null ? { rewatch_round: e.rewatch_round, rewatch_started_at: e.rewatch_started_at } : {})

/**
 * THE way back to an earlier status. The database takes Completed → Watching for a new rewatch and starts its round (161);
 * on the way back that is nobody's wish, so a title that had none loses it again. That second write touches the round alone:
 * nothing of it is sent to Trakt.
 */
export async function putStatusBack(kind: 'movie' | 'tv', entryId: string, before: StatusBefore): Promise<void> {
  const save = (p: object) => (kind === 'movie' ? updateMovieEntry(entryId, p) : updateTVEntry(entryId, p))
  const now = await save(before)
  if (before.status === 'watching' && before.rewatch_round == null && now.rewatch_round != null) await save({ rewatch_round: null })
}

/** What "Not watched" took off a film: its watches' dates, and how it stood. */
export interface WatchesTaken { dates: (string | null)[]; before: StatusBefore }
export const takenFrom = (entry: UserMovieEntry): WatchesTaken => ({ dates: (entry.watches ?? []).map(w => w.watched_at), before: { status: entry.status, ...roundBefore(entry) } })

/** A film back on the Wishlist with no watches. The status is the unmark: the database removes every watch and sends the movie-wide remove to Trakt. */
export async function takeMovieWatches(entry: UserMovieEntry): Promise<WatchesTaken> {
  // Before 149 (no watch list) the cache columns are still the data.
  await updateMovieEntry(entry.id, entry.watches ? { status: 'wishlist' } : { status: 'wishlist', watched_at: null, repeat_count: 0 })
  return takenFrom(entry)
}

/** …and as it was: each watch at its own date (new plays on Trakt), and its status. Tried again after half of it, it adds no watch twice. */
export async function putMovieWatchesBack(entryId: string, was: WatchesTaken): Promise<void> {
  const have = (await fetchMovieWatches([entryId])).get(entryId) ?? []
  // The first watch makes it Completed again; another status it had comes back after.
  await addWatches(missingDates(was.dates, have.map(w => w.watched_at)).map(at => ({ target: { kind: 'movie' as const, movieEntryId: entryId }, at })))
  if (was.before.status !== 'completed') await putStatusBack('movie', entryId, was.before)
}
