import { supabase } from '../../integrations/supabase/client'
import { readRow, type SearchRow } from './searchRules'

const notThere = (e: { code?: string }) => e.code === 'PGRST202' || e.code === '42883'

/**
 * The owner's things with these words in their name (257's app_search, as the caller), in the order they are shown. Null: this
 * database has no such search yet (257 not applied) — the search then finds pages and the app's own tasks, as before it.
 * The words go in the body of the call, never in an address.
 */
export async function searchEverything(query: string, today: string, signal?: AbortSignal): Promise<SearchRow[] | null> {
  const call = supabase.rpc('app_search', { p_query: query })
  const { data, error } = await (signal ? call.abortSignal(signal) : call)
  if (error) {
    if (notThere(error)) return null
    throw error
  }
  return (Array.isArray(data) ? data : []).flatMap(r => readRow(r, today) ?? [])
}
