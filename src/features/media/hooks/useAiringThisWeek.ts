import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { getBasic } from '../api/tmdbApi'
import { useTVSeries } from './useTVSeries'
import { useTraktCalendar } from '../trakt/useTraktExtras'
import { useTraktStatus } from '../trakt/useTrakt'
import { showsEpisodes } from '../libraryModel'
import { useTodayStr } from '../../../shared/hooks/useToday'

export interface AiringItem { key: string; tmdbId: number; title: string; poster: string | null; season: number; episode: number; episodeTitle: string | null; airDate: string }

const inWeek = (day: string, today: string, end: string) => day >= today && day <= end

/**
 * New episodes of your shows in the next 7 days — shows you're Watching or
 * have Completed (a finished show's new season still shows up), never one
 * that is only on the wishlist. With Trakt: its "my shows" calendar, filtered
 * by the library status. Without: TMDB's next episode of each such show.
 */
export function useAiringThisWeek(enabled = true) {
  const { data: tv = [] } = useTVSeries()
  const { data: trakt, isPending: traktUnknown } = useTraktStatus()
  const cal = useTraktCalendar()
  // In-progress shows first; TMDB only has a next episode for a show still running.
  const following = [
    ...tv.filter(e => e.status === 'watching'),
    ...tv.filter(e => e.status === 'completed'),
  ].slice(0, 30)
  // Not before Trakt's status is known: with Trakt connected its calendar answers for all of them in one request.
  const useTmdb = enabled && !traktUnknown && !trakt?.connected
  // The local day, read on every render: the installed app stays open for days.
  const today = useTodayStr()
  const end = shiftDateStr(today, 6)
  const basics = useQueries({
    queries: following.map(e => ({
      queryKey: qk.media.tmdbQuery('basic', 'tv', e.tv_series.tmdb_id),
      queryFn: () => getBasic('tv', e.tv_series.tmdb_id),
      enabled: useTmdb,
      staleTime: STALE.day,
    })),
  })

  return useMemo(() => {
    const poster = new Map(tv.map(e => [e.tv_series.tmdb_id, e.tv_series.poster_path]))
    const status = new Map(tv.map(e => [e.tv_series.tmdb_id, e.status]))
    let items: AiringItem[]
    if (trakt?.connected) {
      items = (cal.data ?? [])
        .filter(c => c.tmdb && showsEpisodes(status.get(c.tmdb)) && c.firstAired && c.season != null && c.episode != null && inWeek(new Date(c.firstAired).toLocaleDateString('sv-SE'), today, end))
        .map(c => ({ key: `${c.tmdb}:${c.season}:${c.episode}`, tmdbId: c.tmdb!, title: c.showTitle, poster: poster.get(c.tmdb!) ?? null, season: c.season!, episode: c.episode!, episodeTitle: c.episodeTitle, airDate: c.firstAired! }))
    } else {
      items = basics.flatMap((q, i) => {
        const n = q.data?.next_episode_to_air
        const e = following[i]
        if (!n?.air_date || !inWeek(n.air_date, today, end)) return []
        return [{ key: `${e.tv_series.tmdb_id}:${n.season_number}:${n.episode_number}`, tmdbId: e.tv_series.tmdb_id, title: e.tv_series.title, poster: e.tv_series.poster_path, season: n.season_number, episode: n.episode_number, episodeTitle: n.name || null, airDate: n.air_date }]
      })
    }
    return items.sort((a, b) => a.airDate.localeCompare(b.airDate))
  }, [trakt?.connected, cal.data, basics, following, tv, today, end])
}
