// Film bookmarks for the weekly report (migration 218, `media_bookmarks`; owner, 03.12.2026: "a small thing like a
// bookmark on the movies that are upcoming or not released yet so it adds to batch api weekly report"). A separate mark,
// not Wishlist. Pure and type-only: scripts/verify-media-bookmarks.cjs runs it.

/** What the toggle knows about a film: TMDB's release date, its status when the screen has it, the Norwegian cinema date. */
export interface BookmarkFilm {
  tmdbId: number
  title: string
  posterPath: string | null
  /** TMDB's release date (yyyy-MM-dd), '' or null when TMDB has none. */
  releaseDate?: string | null
  /** TMDB's status ("Released", "Post Production" …) — only the film's page has it. */
  status?: string | null
  /** The Norwegian cinema date the daily check stored (`media_title_state.no_cinema_date`). */
  norwayDate?: string | null
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (v: string | null | undefined) => (v && ISO_DAY.test(v) ? v : null)

/** TMDB's statuses of a film that is not out yet (a film without a date is "not released yet" only on its word). */
const BEFORE_RELEASE = new Set(['Rumored', 'Planned', 'In Production', 'Post Production'])

/**
 * Not out yet: the release date or the Norwegian cinema date is after today ("Coming soon" is the date, never a stored
 * status — libraryModel's rule), or there is no date yet and TMDB says it is still being made. A cancelled film is never
 * upcoming; a film with no date and no status (a search hit) is not guessed at.
 */
export function isUnreleasedFilm(film: Pick<BookmarkFilm, 'releaseDate' | 'status' | 'norwayDate'>, today: string): boolean {
  if (film.status === 'Canceled') return false
  const release = day(film.releaseDate)
  const norway = day(film.norwayDate)
  if (release && release > today) return true
  if (norway && norway > today) return true
  if (release || norway) return false
  return !!film.status && BEFORE_RELEASE.has(film.status)
}

/** The toggle shows on a film that isn't out yet, and on a bookmarked one whatever its date (so it can be taken off). */
export const showBookmarkToggle = (film: Pick<BookmarkFilm, 'releaseDate' | 'status' | 'norwayDate'>, bookmarked: boolean, today: string): boolean =>
  bookmarked || isUnreleasedFilm(film, today)

export const BOOKMARK_TIP = 'Bookmark for the weekly report'
export const BOOKMARKED_TIP = 'Bookmarked for the weekly report — tap to remove'

/** A bookmark as the browser writes it: checked where it enters (a TMDB answer or a screen's row). */
export interface BookmarkInput { tmdb_id: number; title: string; poster_path: string | null }

const TITLE_MAX = 300
const POSTER = /^\/[A-Za-z0-9_-]{1,100}\.(?:jpg|jpeg|png|webp)$/

export function cleanBookmarkInput(film: Pick<BookmarkFilm, 'tmdbId' | 'title' | 'posterPath'>): BookmarkInput {
  if (!Number.isInteger(film.tmdbId) || film.tmdbId <= 0 || film.tmdbId > 2_147_483_647) throw new Error('Not a TMDB film id')
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  const title = String(film.title ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX)
  if (!title) throw new Error('The film has no title')
  const poster = film.posterPath && POSTER.test(film.posterPath) ? film.posterPath : null
  return { tmdb_id: film.tmdbId, title, poster_path: poster }
}

/** Which date a bookmarked film shows: the Norwegian cinema date when the daily check found one, else TMDB's. */
export function bookmarkDate(norwayDate: string | null | undefined, releaseDate: string | null | undefined): { date: string; norway: boolean } | null {
  const norway = day(norwayDate)
  if (norway) return { date: norway, norway: true }
  const release = day(releaseDate)
  return release ? { date: release, norway: false } : null
}

/** The list's order: upcoming films nearest first, then films without a date, then the ones already out (newest out first). */
export function sortBookmarks<T extends { title: string; date: string | null }>(rows: readonly T[], today: string): T[] {
  const band = (r: T) => (r.date == null ? 1 : r.date > today ? 0 : 2)
  return [...rows].sort((a, b) => band(a) - band(b)
    || (band(a) === 0 ? a.date!.localeCompare(b.date!) : band(a) === 2 ? b.date!.localeCompare(a.date!) : 0)
    || a.title.localeCompare(b.title))
}
