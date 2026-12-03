import { supabase } from '../../../integrations/supabase/client'
import type { MediaType } from '../types'

// media_title_state (218): the daily check's last look at each library or bookmarked title. The server writes it; the
// browser reads its own rows. Before 218 (or its first run) there is nothing: an empty answer, never a guess.

/** The dates the screens use: a film's Norwegian cinema date, a show's next episode and its air date. */
export interface TitleState {
  tmdb_id: number
  no_cinema_date: string | null
  next_air_date: string | null
  next_episode: number | null
}

const missingTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /Could not find the table/i.test(e.message ?? ''))

export async function fetchTitleStates(type: MediaType, tmdbIds: readonly number[]): Promise<TitleState[]> {
  if (!tmdbIds.length) return []
  const { data, error } = await supabase.from('media_title_state').select('tmdb_id, no_cinema_date, next_air_date, next_episode')
    .eq('media_type', type).in('tmdb_id', [...tmdbIds])
  if (missingTable(error)) return []
  if (error) throw error
  return (data ?? []) as TitleState[]
}
