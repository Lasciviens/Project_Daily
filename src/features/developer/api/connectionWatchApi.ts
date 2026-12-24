import { supabase } from '../../../integrations/supabase/client'
import { watchedFromRow, type WatchedConnection } from '../connectionWatch'

/** The owner's watched connections that are set up (248's connections_status: the caller's own, no argument). Before 248
 *  there is no such function: none, and each card shows the time it knows itself. */
export async function fetchConnectionWatch(): Promise<WatchedConnection[]> {
  const { data, error } = await supabase.rpc('connections_status')
  if (error) {
    if (['42883', 'PGRST202'].includes(error.code ?? '')) return []
    throw error
  }
  return (Array.isArray(data) ? data : []).map(r => watchedFromRow(r as Record<string, unknown>)).filter((w): w is WatchedConnection => w !== null)
}
