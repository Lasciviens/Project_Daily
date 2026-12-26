import { useMemo } from 'react'
import { asOne, bestFirst, joined, rowsOf } from '../bothLists'
import type { GenreChoice } from '../genres'
import { typesOf } from '../typePick'
import type { MediaType, TMDBSearchMovie, TMDBSearchTV, TypePick } from '../types'
import { useSearchTitles } from './useTMDB'

type Hit = TMDBSearchMovie | TMDBSearchTV
const isMovie = (r: Hit): r is TMDBSearchMovie => 'title' in r
const nameOf = (r: Hit) => (isMovie(r) ? r.title : r.name)

/**
 * What TMDB found of the picked types, as one list with one shape. Both are asked whatever is picked (the switch counts
 * them), so All asks nothing more; there they are one list, best match first.
 */
export function useSearchHits(query: string, pick: TypePick, genres: readonly GenreChoice[]) {
  const read = { movie: useSearchTitles('movie', query), tv: useSearchTitles('tv', query) }
  const movies = read.movie.data, shows = read.tv.data
  const list = asOne<Hit>(typesOf(pick).map(type => ({ type, read: read[type] })))
  const { steps } = list
  const hits = useMemo(() => joined(typesOf(pick).map(type => rowsOf<Hit>(type, (type === 'movie' ? movies : shows)?.pages ?? []).map(h => {
    const date = (isMovie(h) ? h.release_date : h.first_air_date) || null
    return {
      type, step: h.step, id: h.id, title: nameOf(h), date, year: date ? Number(date.slice(0, 4)) || null : null, posterPath: h.poster_path, language: h.original_language,
      rating: h.vote_average, votes: h.vote_count ?? 0, genres: genres.filter(g => g.ids[type] != null && h.genre_ids?.includes(g.ids[type])).map(g => g.name),
    }
  })), steps, bestFirst(query)), [pick, movies, shows, genres, steps, query])
  /** The first titles of both, whatever is picked: who the words name depends on them (people.ts). */
  const named = useMemo(() => [movies, shows].flatMap(d => d?.pages[0]?.results ?? []).map(h => ({ title: nameOf(h), votes: h.vote_count ?? 0 })), [movies, shows])
  return { ...list, hits, named, total: (type: MediaType) => read[type].data?.pages[0]?.total ?? 0 }
}
