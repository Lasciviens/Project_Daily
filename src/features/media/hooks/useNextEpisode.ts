import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchWatchedEpisodes } from '../api/watchedEpisodesApi'
import { fetchRewatchRound } from '../api/tvApi'
import { getTVSeasons } from '../api/tmdbApi'
import { airedRegularEpisodes, doneInRound, nextInRound, roundProgress } from '../watches'
import { seasonQuery } from './seasonQuery'
import { todayStr } from '../../../shared/utils/dateUtils'

// "What should I watch next?" computed from ACTUAL watched-episode rows
// (user_tv_episodes), not from the entry's cached counters — the cache was
// stale for months (see migration 050) and this hook must stay correct even
// if it goes stale again. TMDB season data supplies the episode title/air
// date and the season boundary (when the next episode rolls into S+1).
//
// Watching it again (migration 149's rewatch_round + rewatch_started_at):
// next is the first aired regular episode with no watch since the round
// started (S01E01 first; once it is watched again, S01E02 — a pilot watched
// three times before doesn't count), and `rewatch` says how far the round is.
// Marking it adds a watch (`again`), never moves a date.
export interface NextEpisodeInfo {
  caughtUp:      boolean
  season:        number | null   // null when caught up
  episode:       number | null
  episodeTitle:  string | null
  airDate:       string | null   // ISO date; future = not yet released
  released:      boolean
  watchedCount:  number
  totalEpisodes: number | null   // series-wide, from tv_series when known
  lastWatched:   { season: number; episode: number } | null
  /** A rewatch under way: its round and how far it is (episodes at the round, of the aired ones). */
  rewatch?:      { round: number; done: number; total: number } | null
}

/** The season as the episode list reads it: whoever comes first reads it once. */
const seasonOf = (qc: QueryClient, tmdbId: number, season: number) => qc.fetchQuery({ ...seasonQuery(tmdbId, season), retry: false })

async function withEpisode(qc: QueryClient, tmdbId: number, season: number, episode: number) {
  try {
    const ep = (await seasonOf(qc, tmdbId, season)).episodes?.find(e => e.episode_number === episode)
    const airDate = ep?.air_date ?? null
    return { episodeTitle: ep?.name ?? null, airDate, released: airDate != null ? airDate <= todayStr() : false }
  } catch {
    return { episodeTitle: null, airDate: null, released: true }
  }
}

async function computeNextEpisode(
  qc: QueryClient,
  tvEntryId: string | null,
  tmdbId: number,
  totalEpisodes: number | null,
): Promise<NextEpisodeInfo> {
  // No library entry yet (a show just picked from TMDB's search): nothing watched, no rewatch — the same rule from S1E1.
  const [watched, rewatchOf] = tvEntryId
    ? await Promise.all([fetchWatchedEpisodes(tvEntryId), fetchRewatchRound(tvEntryId)])
    : [[], null] as const
  const watchedCount = watched.length

  // Max watched (season, episode) — rows arrive sorted asc by season, episode. A special (season 0) is no place in the show.
  const last = watched.findLast(w => w.season_number > 0) ?? null
  const lastWatched = last ? { season: last.season_number, episode: last.episode_number } : null

  const base = { watchedCount, totalEpisodes, lastWatched }

  if (rewatchOf) {
    try {
      const aired = airedRegularEpisodes(await getTVSeasons(tmdbId))
      const done = doneInRound(watched, rewatchOf.startedAt)
      const rewatch = { round: rewatchOf.round, ...roundProgress(aired, done) }
      const next = nextInRound(aired, done)
      if (!next) return { ...base, rewatch, caughtUp: true, season: null, episode: null, episodeTitle: null, airDate: null, released: false }
      return { ...base, rewatch, caughtUp: false, season: next.season, episode: next.episode, ...(await withEpisode(qc, tmdbId, next.season, next.episode)) }
    } catch {
      // TMDB unreachable: the round's place can't be known — fall through to the plain next episode.
    }
  }

  // Nothing watched yet → next is simply S1E1.
  let candSeason  = last ? last.season_number : 1
  let candEpisode = last ? last.episode_number + 1 : 1

  // Does the candidate exist in its season? If past the season's end, roll
  // into the next season's E1; if THAT season doesn't exist either → caught up.
  try {
    let seasonData = await seasonOf(qc, tmdbId, candSeason)
    if (candEpisode > (seasonData.episodes?.length ?? 0)) {
      candSeason += 1
      candEpisode = 1
      try {
        seasonData = await seasonOf(qc, tmdbId, candSeason)
      } catch {
        return { ...base, caughtUp: true, season: null, episode: null, episodeTitle: null, airDate: null, released: false }
      }
      if ((seasonData.episodes?.length ?? 0) === 0) {
        return { ...base, caughtUp: true, season: null, episode: null, episodeTitle: null, airDate: null, released: false }
      }
    }
    const ep = seasonData.episodes?.find(e => e.episode_number === candEpisode)
    const airDate = ep?.air_date ?? null
    return {
      ...base,
      caughtUp:     false,
      season:       candSeason,
      episode:      candEpisode,
      episodeTitle: ep?.name ?? null,
      airDate,
      released:     airDate != null ? airDate <= todayStr() : false,
    }
  } catch {
    // TMDB unreachable — still return the computed position, just without
    // title/air-date enrichment (better than an empty card).
    return { ...base, caughtUp: false, season: candSeason, episode: candEpisode, episodeTitle: null, airDate: null, released: true }
  }
}

/** The same rule for a show that isn't in the library yet (picked from TMDB's search on the item screen): nothing is
 *  watched, so its first aired episode — S1E1 when it has aired. */
export function useNextEpisodeOfNewShow(tmdbId: number | null) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: qk.media.nextEpisode(`tmdb-${tmdbId ?? ''}`),
    queryFn:  () => computeNextEpisode(qc, null, tmdbId!, null),
    enabled:  !!tmdbId,
    staleTime: STALE.short,
  })
}

export function useNextEpisode(
  tvEntryId: string | null,
  tmdbId: number | null,
  totalEpisodes: number | null,
) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: qk.media.nextEpisode(tvEntryId ?? ''),
    queryFn:  () => computeNextEpisode(qc, tvEntryId!, tmdbId!, totalEpisodes ?? null),
    enabled:  !!tvEntryId && !!tmdbId,
    staleTime: STALE.short,
  })
}
