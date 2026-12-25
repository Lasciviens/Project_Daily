import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import type { UserTVEntry, TMDBTVSeries } from '../types'
import { TV_ENTRY_COLUMNS, tvEntry } from './libraryColumns'

/** The library's shows, paged past 1,000 rows as the films are. */
export async function fetchUserTVEntries(): Promise<UserTVEntry[]> {
  const out: UserTVEntry[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('user_tv_entries').select(TV_ENTRY_COLUMNS)
      .order('created_at', { ascending: false }).order('id').range(from, from + 999)
    if (error) throw error
    const rows = (data ?? []) as unknown[]
    out.push(...rows.map(tvEntry<UserTVEntry>))
    if (rows.length < 1000) return out
  }
}

/** Stores TMDB's whole answer; only the row's id comes back. */
export async function upsertTVSeries(tmdb: TMDBTVSeries): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from('tv_series')
    .upsert(
      {
        tmdb_id:             tmdb.id,
        title:               tmdb.name,
        original_title:      tmdb.original_name,
        overview:            tmdb.overview,
        first_air_date:      tmdb.first_air_date || null,
        last_air_date:       tmdb.last_air_date  || null,
        status:              tmdb.status,
        episode_run_time:    tmdb.episode_run_time[0] ?? null,
        number_of_seasons:   tmdb.number_of_seasons,
        number_of_episodes:  tmdb.number_of_episodes,
        poster_path:         tmdb.poster_path,
        backdrop_path:       tmdb.backdrop_path,
        genres:              tmdb.genres,
        tmdb_rating:         tmdb.vote_average,
        tmdb_vote_count:     tmdb.vote_count,
        metadata_json:       tmdb,
      },
      { onConflict: 'tmdb_id' }
    )
    .select('id')
    .single()
  if (error) throw error
  return data
}

export async function addTVEntry(
  tvSeriesId: string,
  status: UserTVEntry['status'],
  priority: UserTVEntry['priority'] = 'medium',
  extra: Partial<Pick<UserTVEntry, 'started_at' | 'finished_at'>> = {},
): Promise<UserTVEntry> {
  const user = await requireUser()

  const { data, error } = await supabase
    .from('user_tv_entries')
    .insert({ user_id: user.id, tv_series_id: tvSeriesId, status, priority, ...extra })
    .select(TV_ENTRY_COLUMNS)
    .single()
  if (error) throw error
  return tvEntry(data)
}

export async function updateTVEntry(
  id: string,
  patch: Partial<Pick<UserTVEntry, 'status' | 'priority' | 'personal_note' | 'rating' | 'current_season' | 'current_episode' | 'planned_date' | 'notify_before_days' | 'repeat_count' | 'started_at' | 'finished_at' | 'is_favorite' | 'rewatch_round' | 'rewatch_started_at'>>
): Promise<UserTVEntry> {
  const { data, error } = await supabase
    .from('user_tv_entries')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select(TV_ENTRY_COLUMNS)
    .single()
  if (error) throw error
  return tvEntry(data)
}


/** The round a show is being watched again in and when it started (migration 149); null when it isn't. */
export async function fetchRewatchRound(tvEntryId: string): Promise<{ round: number; startedAt: string } | null> {
  const { data, error } = await supabase.from('user_tv_entries').select('status, rewatch_round, rewatch_started_at').eq('id', tvEntryId).maybeSingle()
  // Fallback (remove once 149 has run everywhere): no rewatch columns = no rewatch.
  if (error && ['42703', 'PGRST204'].includes(String(error.code))) return null
  if (error) throw error
  const row = data as { status?: string; rewatch_round?: number | null; rewatch_started_at?: string | null } | null
  return row && (row.status === 'watching' || row.status === 'paused') && (row.rewatch_round ?? 0) >= 2 && row.rewatch_started_at
    ? { round: row.rewatch_round!, startedAt: row.rewatch_started_at } : null
}
