import { supabase } from '../../../integrations/supabase/client'
import { KassalQuotaError, noteQuotaAnswer, quotaStoppedUntil } from '../../shop/kassalQuota'
import type { BarcodeProduct } from './openFoodFactsApi'

// ─────────────────────────────────────────────────────────────────────────────
//  Kassalapp (kassal.app) — Norwegian grocery products (name + barcode + price
//  + nutrition). Needs a personal API token, so it's proxied by the
//  `food-search` edge function (KASSALAPP_API_KEY stays server-side, never in
//  the client). Returns the same per-100g BarcodeProduct shape as Open Food
//  Facts so the UI treats both identically.
// ─────────────────────────────────────────────────────────────────────────────

// We've committed to Kassalapp (token provisioned). If the edge function isn't
// deployed / the key is unset yet, searchBrandedFoods just errors and callers
// fall back to Open Food Facts — no crash.
export function isKassalappEnabled(): boolean {
  return true
}

// While Kassalapp's quota for the month is known to be used up (`shop/kassalQuota.ts`, shared with Shop's quick list)
// nothing is sent: the search throws the sentence that says so, and its caller goes on with Open Food Facts.
export async function searchBrandedFoods(query: string): Promise<BarcodeProduct[]> {
  const q = query.trim()
  if (!q) return []
  const stopped = quotaStoppedUntil()
  if (stopped) throw new KassalQuotaError(stopped)
  const { data, error } = await supabase.functions.invoke('food-search', { body: { search: q } })
  if (error) throw error
  const reset = noteQuotaAnswer(data, q)
  if (reset) throw new KassalQuotaError(reset)
  // A failed or timed-out Kassalapp call is said, never shown as "no results": the caller goes on with Open Food Facts.
  if (typeof data?.error === 'string' && data.error !== 'not_configured') throw new Error('Kassalapp did not answer — try again in a moment.')
  return (data?.products ?? []) as BarcodeProduct[]
}
