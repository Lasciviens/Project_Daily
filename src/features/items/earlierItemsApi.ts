import { supabase } from '../../integrations/supabase/client'
import { earlierItemOf, type EarlierItem } from './earlierItems'

/** The owner's earlier items that fit the words typed so far, best first, five at most (256's app_similar_items). A failure —
 *  also a database without 256 — is no list and no message: it is only an offer. */
export async function fetchEarlierItems(words: string): Promise<EarlierItem[]> {
  const { data, error } = await supabase.rpc('app_similar_items', { p_text: words })
  return error || !Array.isArray(data) ? [] : data.map(earlierItemOf).filter((e): e is EarlierItem => e !== null)
}
