import type { MediaStatus, TMDBTVFull, UserMovieEntry, UserTVEntry, WatchedEpisode } from './types'
import { airedRegularEpisodes, cacheWatches, type RoundEpisode } from './watches'
import { resolveWatchedAt, seriesWatchedDates, type WatchedWhen } from './watchedWhen'

// What picking a status does to a title: one set of rules for its page (MediaLibraryControls) and for several titles at
// once (useManyTitles), so neither skips what the other does. Pure (scripts/verify-media-many.cjs).

export interface StatusPatch { status: MediaStatus; watched_at?: string | null; started_at?: string | null; finished_at?: string | null }
export type StatusStep =
  /** The status alone (and a show's first start). `same`: it has it already. */
  | { do: 'patch'; patch: StatusPatch; same: boolean }
  /** Completed: "when did you watch it?" first. */
  | { do: 'complete' }
  /** Completed while a film is watched again: one more watch, at its own time; the database ends the round. */
  | { do: 'finish-rewatch' }
  /** …while a show is: it goes back to Completed. */
  | { do: 'end-rewatch'; patch: StatusPatch }
  /** Watching on a finished title is watching it again (161). */
  | { do: 'start-rewatch' }
  /** Wishlist on a watched film takes every watch off, here and on Trakt: asked first. */
  | { do: 'not-watched' }

/** The round a title is being watched again in (149). */
export const roundOf = (e: Pick<UserMovieEntry | UserTVEntry, 'status' | 'rewatch_round'>): number | null => (e.status === 'watching' || e.status === 'paused' ? e.rewatch_round ?? null : null)

export function movieStep(e: UserMovieEntry, status: MediaStatus): StatusStep {
  const wanted = status === 'wishlist' || status === 'upcoming'
  if (status === 'completed' && roundOf(e) != null) return { do: 'finish-rewatch' }
  if (status === 'watching' && e.status === 'completed') return { do: 'start-rewatch' }
  if (wanted && (e.watches ?? cacheWatches(e)).length > 0 && (e.watches || e.status === 'completed')) return { do: 'not-watched' }
  if (status === 'completed' && e.status !== 'completed') return { do: 'complete' }
  return { do: 'patch', patch: { status }, same: e.status === status }
}

/** `allWatched`: every aired episode has a watch, by TMDB's live data — asked only where it decides. */
export function showStep(e: UserTVEntry, status: MediaStatus, allWatched: () => boolean, now: string): StatusStep {
  if (status === 'completed' && roundOf(e) != null) return { do: 'end-rewatch', patch: { status } }
  // One back on Watching for a new season is plain watching.
  if (status === 'watching' && e.status === 'completed' && allWatched()) return { do: 'start-rewatch' }
  if (status === 'completed' && e.status !== 'completed') return { do: 'complete' }
  // The first Watching stamps started_at — otherwise watch-hours undercount.
  return { do: 'patch', patch: { status, ...(status === 'watching' && !e.started_at ? { started_at: now } : {}) }, same: e.status === status }
}

/** Every aired regular episode of the show has a watch. */
export function allAiredWatched(tv: Parameters<typeof airedRegularEpisodes>[0] | null | undefined, watched: readonly WatchedEpisode[]): boolean {
  const aired = tv ? airedRegularEpisodes(tv) : []
  const have = new Set(watched.map(w => `${w.season_number}x${w.episode_number}`))
  return aired.length > 0 && aired.every(e => have.has(`${e.season}x${e.episode}`))
}

/** Every regular episode TMDB lists, aired or not. */
export const regularEpisodes = (tv: Pick<TMDBTVFull, 'seasons'>): RoundEpisode[] => (tv.seasons ?? []).filter(s => s.season_number > 0)
  .flatMap(s => Array.from({ length: s.episode_count }, (_, i) => ({ season: s.season_number, episode: i + 1 })))

/** Completing a show marks every episode that has aired by `today` and has no watch yet. `dates`: `SxE` → yyyy-MM-dd. */
export function airedUnwatched(all: readonly RoundEpisode[], dates: ReadonlyMap<string, string | null>, watched: readonly WatchedEpisode[], today: string): (RoundEpisode & { aired: string })[] {
  const have = new Set(watched.map(w => `${w.season_number}x${w.episode_number}`))
  return all.flatMap(e => {
    const aired = dates.get(`${e.season}x${e.episode}`)
    return aired && aired <= today && !have.has(`${e.season}x${e.episode}`) ? [{ ...e, aired }] : []
  })
}
/** …each at the chosen time: Release date is its own air date. */
export const atTheirTime = (episodes: readonly (RoundEpisode & { aired: string })[], when: WatchedWhen, now: string) =>
  episodes.map(({ season, episode, aired }) => ({ season, episode, at: resolveWatchedAt(when, aired, 'episode', now)! }))

export const completedMovie = (when: WatchedWhen, release: string | null | undefined, now: string): StatusPatch => ({ status: 'completed', watched_at: resolveWatchedAt(when, release, 'movie', now) })
/** A finished show's days follow the answer; a start it has stays. */
export function completedShow(e: Pick<UserTVEntry, 'started_at'>, when: WatchedWhen, firstAir: string | null | undefined, lastAir: string | null | undefined, now: string): StatusPatch {
  const d = seriesWatchedDates(when, firstAir, lastAir, now)
  return { status: 'completed', finished_at: d.finished_at, ...(e.started_at ? {} : { started_at: d.started_at }) }
}
