import { supabase } from '../../../integrations/supabase/client'
import type { UserMovieEntry, UserTVEntry } from '../types'

const COLUMNS = {
  movie: 'id, status, rewatch_round, rewatch_started_at, watched_at, repeat_count, is_favorite',
  tv: 'id, status, rewatch_round, rewatch_started_at, started_at, finished_at, is_favorite',
} as const
type State = Partial<Pick<UserMovieEntry & UserTVEntry, 'rewatch_round' | 'rewatch_started_at' | 'watched_at' | 'repeat_count' | 'started_at' | 'finished_at' | 'is_favorite'>> & { id: string }

/** How library entries stand in the database right now, by id: an earlier try may have got through though its answer was lost. */
export async function fetchEntryStates(kind: 'movie' | 'tv', ids: readonly string[]): Promise<Map<string, State>> {
  const out = new Map<string, State>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from(kind === 'movie' ? 'user_movie_entries' : 'user_tv_entries').select(COLUMNS[kind]).in('id', ids.slice(i, i + 100))
    if (error) throw error
    for (const row of (data ?? []) as unknown as State[]) out.set(row.id, row)
  }
  return out
}
