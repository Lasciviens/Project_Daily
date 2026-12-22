import type { QueryClient } from '@tanstack/react-query'
import { bookmarksQuery } from './bookmarks/useBookmarks'
import { cinemaVisitsQuery } from './hooks/useCinemaVisits'
import { userMoviesQuery } from './hooks/useMovies'
import { userTvQuery } from './hooks/useTVSeries'

/**
 * Media's first reads (app/openedPageReads.ts starts them when the app may read): the library — films, series,
 * cinema visits — and the bookmarks. Trakt's status (an edge function, with a retry rule of its own) and TMDB's
 * lists (which list is the page's own choice) read when the page mounts. A link into the page (`?view=`,
 * `?status=`) starts none of these (startReadsRules.readsPageOf).
 */
export function startReads(qc: QueryClient): void {
  void qc.prefetchQuery(userMoviesQuery())
  void qc.prefetchQuery(userTvQuery())
  void qc.prefetchQuery(cinemaVisitsQuery())
  void qc.prefetchQuery(bookmarksQuery())
}
