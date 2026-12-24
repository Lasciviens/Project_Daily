import type { Movie, TVSeries } from '../types'

// What the library reads of a title, written once. TMDB's whole answer is stored beside these columns
// (`metadata_json`, tens of KB a title) and the app needs one word of it, so a read never asks for `movies(*)` or
// `tv_series(*)`: it names its columns and takes the original language out of the stored answer.

/** Every column a title's type has: one the app starts to use without reading it here (or the reverse) doesn't compile. */
type Columns<T> = { [K in Exclude<keyof T, 'metadata_json'>]-?: true }

const MOVIE: Columns<Movie> = {
  id: true, tmdb_id: true, title: true, original_title: true, release_date: true, runtime: true, poster_path: true, genres: true, tmdb_rating: true,
  rt_critics: true, rt_audience: true, metacritic: true, imdb_rating: true, letterboxd_rating: true, rt_url: true, ratings_fetched_at: true,
}
const TV: Columns<TVSeries> = {
  id: true, tmdb_id: true, title: true, original_title: true, first_air_date: true, episode_run_time: true, number_of_episodes: true, poster_path: true, genres: true, tmdb_rating: true,
  rt_critics: true, rt_audience: true, metacritic: true, imdb_rating: true, letterboxd_rating: true, rt_url: true, ratings_fetched_at: true,
}
const LANGUAGE = 'original_language:metadata_json->>original_language'
const list = (columns: object) => [...Object.keys(columns), LANGUAGE].join(', ')

/** A library entry with its title, as every read and every write that returns a row asks for it. */
export const MOVIE_ENTRY_COLUMNS = `*, movie:movies(${list(MOVIE)})`
export const TV_ENTRY_COLUMNS = `*, tv_series:tv_series(${list(TV)})`

/**
 * A title as answered → the shape the app (and its device copy, one from an earlier build included) holds:
 * the language back where it is stored, in `metadata_json`.
 */
function title<T>(row: unknown): T {
  if (!row || typeof row !== 'object') return row as T
  const { original_language, ...rest } = row as { original_language?: string | null }
  return { ...rest, metadata_json: { original_language: original_language ?? null } } as T
}

export const movieEntry = <E extends { movie: Movie }>(row: unknown): E => ({ ...(row as E), movie: title<Movie>((row as E).movie) })
export const tvEntry = <E extends { tv_series: TVSeries }>(row: unknown): E => ({ ...(row as E), tv_series: title<TVSeries>((row as E).tv_series) })
