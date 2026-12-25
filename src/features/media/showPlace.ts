import { formatDate } from '../../shared/utils/dateFormat'
import type { NextEpisodeInfo } from './hooks/useNextEpisode'
import type { MediaStatus } from './types'

// "Where was I" on a show's page: the season it opens on and the episode it brings into view, from the app's one rule for
// what comes next (useNextEpisode, plain and rewatch). Pure (scripts/verify-media-place.cjs).

export interface ShowPlace {
  /** `next`: that episode is out. `coming`: it has a day. `done`: nothing more is known. */
  state: 'next' | 'coming' | 'done'
  season: number
  /** The episode to watch, or — caught up with nothing dated — the last one watched. */
  episode: number | null
  /** The last regular episode with a watch. */
  last: { season: number; episode: number } | null
  /** Caught up, and with what is to come. */
  line: string | null
}

const code = (s: number, e: number) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`

/** `seasons`: the regular seasons the page has, in order. Null while what comes next is not known. */
export function showPlace(next: NextEpisodeInfo | undefined, seasons: readonly number[]): ShowPlace | null {
  if (!next || seasons.length === 0) return null
  const last = next.lastWatched && seasons.includes(next.lastWatched.season) ? next.lastWatched : null
  const known = !next.caughtUp && next.season != null && next.episode != null && seasons.includes(next.season)
  if (known && (next.released || next.airDate || !last)) {
    const state = next.released || !next.airDate ? 'next' : 'coming'
    return { state, season: next.season!, episode: next.episode, last, line: state === 'coming' && last ? `All caught up · ${code(next.season!, next.episode!)} comes ${formatDate(next.airDate!)}` : null }
  }
  return { state: 'done', season: last?.season ?? seasons[seasons.length - 1], episode: last?.episode ?? null, last, line: last ? 'All caught up' : null }
}

export interface Opening { season: number; /** Bring its episode into view. */ bring: boolean }

/** What a status needs to know before the page can open on the right season. */
export const opensWhereYouWere = (status: MediaStatus | null | undefined) => status === 'watching' || status === 'paused' || status === 'dropped'

/** Watching opens on what comes next and goes there; Paused and Dropped on its season; the rest on the first. */
export function openingOf(status: MediaStatus | null | undefined, place: ShowPlace | null, seasons: readonly number[]): Opening {
  if (!place || !opensWhereYouWere(status)) return { season: seasons[0] ?? 1, bring: false }
  return { season: place.season, bring: status === 'watching' && place.episode != null }
}

/** The season on screen is finished and what comes next is in a later one: where a small button leads. */
export function laterSeason(place: ShowPlace | null, season: number, done: number, aired: number): number | null {
  return place && place.state !== 'done' && place.season > season && aired > 0 && done >= aired ? place.season : null
}

/**
 * How far down to go so that `row` is in view: from the list's own top when the row fits under it, else with the rows
 * before it over it (at least one). All in the scroller's own pixels.
 */
export function bringTo({ view, list, row, height, before }: { view: number; list: number; row: number; height: number; /** The height of the row before it; 0: none. */ before: number }): number {
  const edge = 8
  if (row + height + edge - (list - edge) <= view) return Math.max(0, list - edge)
  const above = Math.min(Math.max(view * 0.4, before + edge), Math.max(0, view - height - edge))
  return Math.max(0, row - above)
}
