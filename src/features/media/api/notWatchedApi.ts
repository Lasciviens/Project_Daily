import type { UserMovieEntry } from '../types'
import { updateMovieEntry } from './moviesApi'
import { addWatches } from './watchesApi'

/** What "Not watched" took off a film: its watches' dates and the status it had. */
export interface WatchesTaken { dates: (string | null)[]; status: UserMovieEntry['status'] }

/** A film back on the Wishlist with no watches. The status is the unmark: the database removes every watch and sends the movie-wide remove to Trakt. */
export async function takeMovieWatches(entry: UserMovieEntry): Promise<WatchesTaken> {
  // Before 149 (no watch list) the cache columns are still the data.
  await updateMovieEntry(entry.id, entry.watches ? { status: 'wishlist' } : { status: 'wishlist', watched_at: null, repeat_count: 0 })
  return { dates: (entry.watches ?? []).map(w => w.watched_at), status: entry.status }
}

/** …and as it was: each watch at its own date (new plays on Trakt), and its status. */
export async function putMovieWatchesBack(entryId: string, was: WatchesTaken): Promise<void> {
  // The first watch makes it Completed again; another status it had comes back after.
  await addWatches(was.dates.map(at => ({ target: { kind: 'movie' as const, movieEntryId: entryId }, at })))
  if (was.status !== 'completed') await updateMovieEntry(entryId, { status: was.status })
}
