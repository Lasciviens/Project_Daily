import { rewatchOf } from './rewatch'
import type { MediaType, TypePick, UserMovieEntry, UserTVEntry } from './types'
import type { Tone } from '../../shared/ui/Tone'
import { stageTones, type Stage } from '../../shared/theme/stage'

// The library as one flat list of posters, shared by the Media overview's
// Library view. Pure and type-only
// (scripts/verify-media-library.cjs).
//
// "Coming soon" is a DATE fact (release/first air date in the future), not a
// manual label: Wishlist = "want to watch, and it's out"; Coming soon = "not
// out yet". The legacy manual `upcoming` movie status shares the wishlist
// pool and is split by date the same way.

export type LibraryBucket = 'coming' | 'wishlist' | 'watching' | 'paused' | 'completed' | 'dropped'
export type LibrarySort = 'added' | 'title' | 'year' | 'release' | 'rating' | 'rt' | 'length' | 'watched'

/** The most titles that can be selected, so one action takes: a bigger library is done in two goes. */
export const MOST_TITLES = 200

export interface LibraryItem {
  mediaType: MediaType
  tmdbId: number
  title: string
  /** As its makers named it ("Kimi no Na wa."): the search finds it by that too. */
  originalTitle?: string | null
  year: number | null
  posterPath: string | null
  bucket: LibraryBucket
  rating: number | null
  addedAt: string
  /** Rotten Tomatoes Tomatometer (MDBList), when known. */
  rt?: number | null
  favorite?: boolean
  /** Being watched again (rewatch.ts): still under Watching, with a mark of its own. */
  rewatch?: boolean
  /** Watched at a cinema at least once (movie_cinema_visits, migration 120). */
  cinema?: boolean
  /** TMDB's original language (ISO 639-1, e.g. "ja"), from the stored record. */
  language?: string | null
  /** Release (movie) or first air date (TV), yyyy-MM-dd. */
  releaseDate?: string | null
  /** TMDB's genre names. */
  genres: string[]
  /** Minutes: the film's, or one episode's. */
  runtime?: number | null
  /** A film's latest watch with a known date. A show's is not in the library's read. */
  watchedAt?: string | null
  /** The services that stream it in Norway (watchServices.ts): undefined before that read, null when the daily check has not looked yet. */
  services?: readonly string[] | null
}

export const BUCKET_LABEL: Record<LibraryBucket, string> = {
  coming: 'Coming soon',
  wishlist: 'Wishlist',
  watching: 'Watching',
  paused: 'Paused',
  completed: 'Completed',
  dropped: 'Dropped',
}

/** What a cover's mark says. */
export const markWord = (bucket: LibraryBucket, rewatch?: boolean) => (rewatch ? 'Rewatching' : BUCKET_LABEL[bucket])

/** Each status's shared stage (shared/theme/stage.ts) — the one colour rule for every page. */
export const BUCKET_STAGE: Record<LibraryBucket, Stage> = {
  completed: 'done',
  watching: 'active',
  paused: 'paused',
  coming: 'upcoming',
  wishlist: 'planned',
  dropped: 'dropped',
}

/** The status mark's tone per status (a tone, never the accent). */
export const BUCKET_TONE: Record<LibraryBucket, Tone> = stageTones(BUCKET_STAGE)

/** Reading order: what you're in the middle of first, then what's next, then the rest. */
export const BUCKET_ORDER: LibraryBucket[] = ['watching', 'paused', 'coming', 'wishlist', 'completed', 'dropped']

const yearOf = (d: string | null | undefined) => (d ? Number(d.slice(0, 4)) || null : null)

function bucketFor(status: string, date: string | null, today: string): LibraryBucket | null {
  if (status === 'wishlist' || status === 'upcoming') return date && date > today ? 'coming' : 'wishlist'
  if (status === 'watching' || status === 'paused' || status === 'completed' || status === 'dropped') return status
  return null
}

export function libraryItems(tab: 'movies' | 'tv', movies: UserMovieEntry[], tv: UserTVEntry[], today: string, cinemaMovieIds?: ReadonlySet<string>): LibraryItem[] {
  const out: LibraryItem[] = []
  if (tab === 'movies') {
    for (const e of movies) {
      const bucket = bucketFor(e.status, e.movie.release_date, today)
      if (bucket) out.push({ mediaType: 'movie', tmdbId: e.movie.tmdb_id, title: e.movie.title, originalTitle: e.movie.original_title, year: yearOf(e.movie.release_date), posterPath: e.movie.poster_path, bucket, rating: e.rating, addedAt: e.created_at, rt: e.movie.rt_critics ?? null, favorite: !!e.is_favorite, rewatch: e.status === 'watching' && !!rewatchOf(e), cinema: !!cinemaMovieIds?.has(e.movie_id), language: e.movie.metadata_json?.original_language ?? null, releaseDate: e.movie.release_date, genres: (e.movie.genres ?? []).map(g => g.name), runtime: e.movie.runtime, watchedAt: e.watched_at })
    }
  } else {
    for (const e of tv) {
      const bucket = bucketFor(e.status, e.tv_series.first_air_date, today)
      if (bucket) out.push({ mediaType: 'tv', tmdbId: e.tv_series.tmdb_id, title: e.tv_series.title, originalTitle: e.tv_series.original_title, year: yearOf(e.tv_series.first_air_date), posterPath: e.tv_series.poster_path, bucket, rating: e.rating, addedAt: e.created_at, rt: e.tv_series.rt_critics ?? null, favorite: !!e.is_favorite, rewatch: e.status === 'watching' && !!rewatchOf(e), language: e.tv_series.metadata_json?.original_language ?? null, releaseDate: e.tv_series.first_air_date, genres: (e.tv_series.genres ?? []).map(g => g.name), runtime: e.tv_series.episode_run_time })
    }
  }
  return out
}

export function bucketCounts(items: readonly LibraryItem[]): Record<LibraryBucket, number> {
  const c: Record<LibraryBucket, number> = { coming: 0, wishlist: 0, watching: 0, paused: 0, completed: 0, dropped: 0 }
  for (const i of items) c[i.bucket]++
  return c
}

/** One collator for every comparison; `localeCompare` looks its own up each time. */
const titles = new Intl.Collator()
const byTitle = (a: LibraryItem, b: LibraryItem) => titles.compare(a.title, b.title)
const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
// What a title doesn't have (a year, a score, a length, a date) puts it last, whichever way the list runs. Titles break ties.
const ORDER: Record<LibrarySort, (a: LibraryItem, b: LibraryItem) => number> = {
  added: (a, b) => text(b.addedAt, a.addedAt) || byTitle(a, b),
  title: byTitle,
  year: (a, b) => (b.year ?? -1) - (a.year ?? -1) || byTitle(a, b),
  // Soonest first (Coming soon's own order).
  release: (a, b) => text(a.releaseDate || '9999', b.releaseDate || '9999') || byTitle(a, b),
  rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || byTitle(a, b),
  rt: (a, b) => (b.rt ?? -1) - (a.rt ?? -1) || byTitle(a, b),
  // Shortest first: what fits the evening.
  length: (a, b) => (a.runtime || 9999) - (b.runtime || 9999) || byTitle(a, b),
  watched: (a, b) => text(b.watchedAt || '', a.watchedAt || '') || byTitle(a, b),
}

export const sortLibrary = (items: readonly LibraryItem[], sort: LibrarySort): LibraryItem[] => [...items].sort(ORDER[sort])

/** One status's titles, or all of them. */
export const inBucket = (items: readonly LibraryItem[], bucket: LibraryBucket | 'all'): readonly LibraryItem[] => (bucket === 'all' ? items : items.filter(i => i.bucket === bucket))

/**
 * Whether a show's upcoming episodes belong in Coming soon / Airing this week:
 * only shows you're Watching or have Completed (a new season). A wishlisted
 * show's episodes are not yours yet (owner, 05.10.2026).
 */
export const showsEpisodes = (status: string | null | undefined) => status === 'watching' || status === 'completed'

const EVERY_SORT: readonly LibrarySort[] = ['added', 'title', 'year', 'release', 'rating', 'rt', 'length']
/** The orders a type offers: a show's last watch is not in the library's read, so among shows (All too) there is no such order. */
export const SORTS_OF: Record<TypePick, readonly LibrarySort[]> = { all: EVERY_SORT, tv: EVERY_SORT, movie: [...EVERY_SORT, 'watched'] }

/** The order a status opens in: Coming soon by release date (nearest first), everything else newest added. */
export const defaultSortFor = (bucket: LibraryBucket | 'all'): LibrarySort => (bucket === 'coming' ? 'release' : 'added')

