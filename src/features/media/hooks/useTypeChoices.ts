import { useMemo } from 'react'
import { genreChoices, type GenreChoice } from '../genres'
import { covers } from '../typePick'
import type { TypePick } from '../types'
import { useGenres } from './useDiscover'
import { useWatchProviders } from './useTMDB'

const NONE: GenreChoice[] = []
/** The genres to choose from, by name: of the picked types only, once each of them has answered. */
export function useGenreChoices(pick: TypePick): GenreChoice[] {
  const movie = useGenres('movie', covers(pick, 'movie')), tv = useGenres('tv', covers(pick, 'tv'))
  const films = covers(pick, 'movie') ? movie.data : undefined, shows = covers(pick, 'tv') ? tv.data : undefined
  const waiting = movie.isLoading || tv.isLoading
  return useMemo(() => (waiting ? NONE : genreChoices({ movie: films, tv: shows })), [waiting, films, shows])
}

/** The streaming services to choose from: of films, of shows, or of both, each once. */
export function useServiceChoices(pick: TypePick) {
  const movie = useWatchProviders('movie', covers(pick, 'movie')), tv = useWatchProviders('tv', covers(pick, 'tv'))
  const seen = new Set<number>()
  const data = [...(covers(pick, 'movie') ? movie.data ?? [] : []), ...(covers(pick, 'tv') ? tv.data ?? [] : [])]
    .filter(p => !seen.has(p.provider_id) && seen.add(p.provider_id)).sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
  return { data, isLoading: movie.isLoading || tv.isLoading }
}
