import { supabase } from '../../../integrations/supabase/client'
import { groceryHistoryOf, groceryHitOf, scanEan, type GroceryHit, type GroceryPrice } from '../groceryModel'
import { KassalQuotaError, noteQuotaAnswer, quotaStoppedUntil } from '../kassalQuota'

// Kassalapp through the `food-search` edge function (the personal key stays
// server-side). Three Shop modes: find a product to match a quick-list row,
// look a scanned barcode up, and price every matched row at each chain in ONE
// call (Kassalapp's bulk prices, ≤ 100 EANs, with 90 days of price history in
// the same call) — its free plan allows 60 calls a minute and 10 000 a
// calendar month. Every product is checked where it enters (`groceryHitOf`),
// and so is each price's history (`groceryHistoryOf`).

const NOT_CONFIGURED = 'Grocery prices need the Kassalapp key on the server (KASSALAPP_API_KEY).'
const NO_ANSWER = 'Kassalapp did not answer — try again in a moment.'

/**
 * One call to `food-search`. While the month's quota is known to be used up nothing is sent (`kassalQuota.ts`): the
 * owner reads why, and the day it starts again. Any other error keeps the words it had.
 */
async function askFoodSearch(body: Record<string, unknown>) {
  const stopped = quotaStoppedUntil()
  if (stopped) throw new KassalQuotaError(stopped)
  const { data, error } = await supabase.functions.invoke('food-search', { body })
  if (error) throw error
  if (data?.error === 'not_configured') throw new Error(NOT_CONFIGURED)
  const reset = noteQuotaAnswer(data, JSON.stringify(body))
  if (reset) throw new KassalQuotaError(reset)
  if (data?.error) throw new Error(NO_ANSWER)
  return data
}

/** Products for a quick-list row: one per EAN, with a picture and one shop's price. */
export async function searchGroceries(query: string): Promise<GroceryHit[]> {
  const q = query.trim()
  if (!q) return []
  const data = await askFoodSearch({ mode: 'grocery_search', search: q })
  const rows: unknown[] = Array.isArray(data?.products) ? data.products : []
  return rows.map(groceryHitOf).filter((h): h is GroceryHit => h != null)
}

/**
 * The product a scanned barcode is (Kassalapp's `/products/ean/{ean}`), or
 * null when Kassalapp doesn't know it. Only an EAN of 8–14 digits is asked;
 * an older function without the mode is told apart by the mode it answers.
 */
export async function lookUpGroceryEan(code: string): Promise<GroceryHit | null> {
  const ean = scanEan(code)
  if (!ean) return null
  const data = await askFoodSearch({ mode: 'grocery_ean', ean })
  if (data?.mode !== 'grocery_ean') throw new Error('Redeploy the food-search function to look up barcodes.')
  const rows: unknown[] = Array.isArray(data.products) ? data.products : []
  return rows.map(groceryHitOf).find((h): h is GroceryHit => h != null) ?? null
}

/**
 * Each EAN's last price at every chain that lists it, old ones too (groceryModel leaves those out), and its last 90
 * days summed up — one call for the whole list. A history that does not hold (or a function deployed before it had
 * one) is null: the row then shows its price as before. An older function without the mode answers nothing.
 */
export async function fetchGroceryPrices(eans: readonly string[]): Promise<GroceryPrice[]> {
  const list = [...new Set(eans)].filter(Boolean).slice(0, 100)
  if (!list.length) return []
  const data = await askFoodSearch({ mode: 'grocery_prices', eans: list })
  if (!Array.isArray(data?.prices)) throw new Error('Redeploy the food-search function to get grocery prices.')
  return (data.prices as GroceryPrice[]).map(p => (p && typeof p === 'object' ? { ...p, history: groceryHistoryOf(p.history) } : p))
}
