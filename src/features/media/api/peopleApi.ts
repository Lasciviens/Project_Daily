import { tmdbFetch } from '../../../integrations/tmdb/client'
import type { TMDBNamed } from './tmdbApi'

// People: the search's row and a person's page (docs/integrations/tmdb.md, "People"). Its own file: only the parts of
// Media that show people load it.

export interface TMDBPersonHit extends TMDBNamed {
  /** Up to three titles TMDB knows them for: how many people voted on those says whether many know the person. */
  known_for?: { vote_count?: number }[]
}
export const searchPeople = (query: string) => tmdbFetch<{ results: TMDBPersonHit[] }>('/search/person', { query })

/** One credit of a person: a film's (`title`, `release_date`) or a show's (`name`, `first_air_date`, `episode_count`). */
export interface TMDBPersonCredit {
  id: number
  media_type: 'movie' | 'tv'
  title?: string
  name?: string
  release_date?: string | null
  first_air_date?: string | null
  poster_path: string | null
  genre_ids?: number[]
  original_language?: string
  vote_count?: number
  adult?: boolean
  video?: boolean
  /** Cast. */
  character?: string
  episode_count?: number
  /** Crew. */
  department?: string
  job?: string
}
export interface TMDBPerson {
  id: number
  name: string
  profile_path: string | null
  known_for_department?: string
  combined_credits?: { cast?: TMDBPersonCredit[]; crew?: TMDBPersonCredit[] }
}
/** A person with every film and show they are credited on, in one request. `id` is TMDB's own (an integer), never text. */
export const getPerson = (id: number) => {
  if (!Number.isSafeInteger(id) || id <= 0) return Promise.reject(new Error('Not a TMDB person'))
  return tmdbFetch<TMDBPerson>(`/person/${id}`, { append_to_response: 'combined_credits' })
}
