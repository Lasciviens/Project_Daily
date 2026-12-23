import { supabase } from '../../../integrations/supabase/client'

export interface RecentlyWatchedItem {
  id:         string
  type:       'movie' | 'tv'
  /** TMDB id — what the `media` entity popup opens by. */
  tmdbId:     number | null
  title:      string
  poster:     string | null
  watched_at: string
  /** An episode's season and number (null for a film). */
  season:     number | null
  episode:    number | null
}

interface MovieRow { id: string; watched_at: string; created_at: string | null; movie: { title: string; poster_path: string | null; tmdb_id: number } | null }
interface EpisodeRow {
  id: string; watched_at: string; created_at: string | null; tv_entry_id: string; season_number: number; episode_number: number
  tv_entry: { tv_series: { title: string; poster_path: string | null; tmdb_id: number } | null } | null
}

const EPISODE_PAGE = 12

/** A title of the list with what orders it: its row's creation time (never shown, so not part of the item). */
interface Ranked { item: RecentlyWatchedItem; created: string | null }

const ms = (iso: string | null) => (iso ? new Date(iso).getTime() || 0 : 0)

/**
 * The list's order: the latest watch first. A watch's time is a whole minute (migration 241), so two titles marked
 * within one minute have equal times; between those the row made later comes first, then the higher id — a fixed
 * order, the same on every read. The row is made by the mark for an episode watched for the first time and for a
 * film added as watched, so there it is the one marked later; a film that was already in the library, or a rewatch,
 * goes by when its row was made (the tables carry no time of the mark itself — that is the watch's own row).
 */
export function byLatestWatch(a: Ranked, b: Ranked): number {
  return ms(b.item.watched_at) - ms(a.item.watched_at)
    || ms(b.created) - ms(a.created)
    || (a.item.id < b.item.id ? 1 : a.item.id > b.item.id ? -1 : 0)
}

function episodeItem(e: EpisodeRow): Ranked {
  const series = e.tv_entry?.tv_series
  return {
    created: e.created_at,
    item: {
      id:         e.id,
      type:       'tv',
      tmdbId:     series?.tmdb_id ?? null,
      title:      series?.title ?? 'Unknown',
      poster:     series?.poster_path ?? null,
      watched_at: e.watched_at,
      season:     e.season_number,
      episode:    e.episode_number,
    },
  }
}

/**
 * The latest episode of up to `limit` series, newest first. A whole season
 * marked at once fills a read with one series, so the next read leaves the
 * series already found out — at most `limit` reads.
 */
async function fetchLatestEpisodes(limit: number): Promise<Ranked[]> {
  const seen = new Set<string>()
  const out: Ranked[] = []
  for (let read = 0; read < limit && out.length < limit; read++) {
    const all = supabase
      .from('user_tv_episodes')
      .select('id, watched_at, created_at, tv_entry_id, season_number, episode_number, tv_entry:user_tv_entries(tv_series(title, poster_path, tmdb_id))')
    const rest = seen.size ? all.not('tv_entry_id', 'in', `(${[...seen].join(',')})`) : all
    const { data, error } = await rest
      .not('watched_at', 'is', null)
      .order('watched_at', { ascending: false })
      // Episodes marked at the same moment (a whole season at once): the higher one is the latest —
      // so the one-per-series pick below keeps it.
      .order('season_number', { ascending: false })
      .order('episode_number', { ascending: false })
      // Two series at the same minute, season and episode: a fixed order, so a full read always ends at the same row.
      .order('created_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(EPISODE_PAGE)
    if (error) throw error
    const rows = (data ?? []) as unknown as EpisodeRow[]
    for (const e of rows) {
      if (seen.has(e.tv_entry_id)) continue
      seen.add(e.tv_entry_id)
      out.push(episodeItem(e))
    }
    if (rows.length < EPISODE_PAGE) break
  }
  // Between series the list's own order decides which ones a full list keeps (not the read's season and episode).
  return out.sort(byLatestWatch).slice(0, limit)
}

/** Last watched titles: completed movies + the latest episode of each series. */
export async function fetchRecentlyWatched(limit = 6): Promise<RecentlyWatchedItem[]> {
  const [movies, episodeItems] = await Promise.all([
    supabase
      .from('user_movie_entries')
      .select('id, watched_at, created_at, movie:movies(title, poster_path, tmdb_id)')
      .not('watched_at', 'is', null)
      .order('watched_at', { ascending: false })
      // The list's own order (byLatestWatch), so the films a full read leaves out are the ones the list would.
      .order('created_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(limit),
    fetchLatestEpisodes(limit),
  ])
  if (movies.error) throw movies.error

  const movieItems: Ranked[] = ((movies.data ?? []) as unknown as MovieRow[]).map(m => ({
    created: m.created_at,
    item: {
      id:         m.id,
      type:       'movie',
      tmdbId:     m.movie?.tmdb_id ?? null,
      title:      m.movie?.title ?? 'Unknown',
      poster:     m.movie?.poster_path ?? null,
      watched_at: m.watched_at,
      season:     null,
      episode:    null,
    },
  }))

  return [...movieItems, ...episodeItems].sort(byLatestWatch).slice(0, limit).map(r => r.item)
}
