import { supabase } from '../../../integrations/supabase/client'
import { WATCH_COLUMNS, pages } from './watchesApi'

/** One watch of a film as stored. */
export interface StoredWatch { id: string; watched_at: string | null; trakt_history_id: number | null; source: 'app' | 'trakt' | 'backfill'; created_at: string }

/** The watches of library films, by their entries: before and after several are changed at once. */
export async function fetchMovieWatches(entryIds: readonly string[]): Promise<Map<string, StoredWatch[]>> {
  const out = new Map<string, StoredWatch[]>(entryIds.map(id => [id, []]))
  for (let i = 0; i < entryIds.length; i += 100) {
    const ids = entryIds.slice(i, i + 100)
    const rows = await pages<StoredWatch & { movie_entry_id: string }>((from, to) => supabase.from('media_watches')
      .select(`movie_entry_id, ${WATCH_COLUMNS}`).in('movie_entry_id', ids).order('id', { ascending: true }).range(from, to))
    for (const { movie_entry_id, ...w } of rows) out.get(movie_entry_id)?.push(w)
  }
  return out
}
