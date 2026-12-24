// Open Food Facts barcode lookup — free, no key, CORS-open (verified:
// access-control-allow-origin: *), so the static GitHub Pages frontend can
// call it directly with no edge-function proxy/deploy. Returns per-100g macros
// shaped for recipe_ingredient_library (the library's canonical basis).
import { fetchWithin, jsonOf, ServiceTrouble } from '../../../shared/net/fetchWithin'
import { containsEveryWord } from '../foodSearch'
import { readFoodScores, type FoodScores } from '../foodScores'

export interface BarcodeProduct {
  code:          string
  name:          string
  brand:         string | null
  calories:      number | null   // per 100g
  protein_g:     number | null
  carbs_g:       number | null
  fat_g:         number | null
  sugar_g:       number | null
  fiber_g:       number | null
  serving_label: string | null
  serving_grams: number | null
  image_url:     string | null   // product photo (image_front then generic)
  source?:       string          // 'openfoodfacts' | 'kassalapp' (set by the search source)
  scores?:       FoodScores | null  // OFF's Nutri-Score, NOVA and Green-Score: shown at review, never saved
}

// Asked for with every product read: the three scores (foodScores.ts). Green-Score
// is `ecoscore_grade` on v2 and the legacy search, `environmental_score_grade` from v3.1.
const SCORE_FIELDS = 'nutriscore_grade,nova_group,ecoscore_grade,environmental_score_grade'

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null)

// Map one OFF product object → our per-100g BarcodeProduct shape (shared by
// barcode lookup and name search).
function toProduct(p: Record<string, unknown>, fallbackCode = ''): BarcodeProduct {
  const n = (p.nutriments ?? {}) as Record<string, unknown>
  let calories = num(n['energy-kcal_100g'])
  if (calories == null && typeof n['energy_100g'] === 'number') calories = num((n['energy_100g'] as number) / 4.184)
  const name = (p.product_name_en as string) || (p.product_name as string) || (p.brands as string) || fallbackCode
  return {
    code: (p.code as string) || fallbackCode,
    name: String(name).trim(),
    brand: (p.brands as string) || null,
    calories,
    protein_g: num(n['proteins_100g']),
    carbs_g:   num(n['carbohydrates_100g']),
    fat_g:     num(n['fat_100g']),
    sugar_g:   num(n['sugars_100g']),
    fiber_g:   num(n['fiber_100g']),
    serving_label: (p.serving_size as string) || null,
    serving_grams: num(p.serving_quantity),
    image_url: (p.image_front_url as string) || (p.image_url as string) || null,
    scores: readFoodScores(p),
  }
}

// The names and brand a result is shown with — what it must contain to count as a match.
function namesAndBrand(p: Record<string, unknown>): string {
  return [p.product_name_en, p.product_name, p.brands].filter((s): s is string => typeof s === 'string').join(' ')
}

// Name search (no barcode) — the PC/online path when you can't scan. Only OFF's
// legacy /cgi/search.pl searches by words: /api/v2/search ignores search_terms
// and answered every query with the most-scanned products in the database
// (docs/integrations/open-food-facts.md). CORS-open + no-key but rate-limited
// (503s under load), so retry a couple of times and let the caller show a "busy"
// state. It still ranks popular, loosely related products first, so a product
// whose names and brand lack a typed word is dropped.
export async function searchFoodsByName(query: string): Promise<BarcodeProduct[]> {
  const q = query.trim()
  if (!q) return []
  const fields = `code,product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,image_front_url,image_url,${SCORE_FIELDS}`
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&fields=${fields}&page_size=50&sort_by=popularity_key`
  let lastStatus = 0
  // All the tries together end within 30 s; a slow OFF is said as busy.
  const until = Date.now() + 30_000
  for (let attempt = 0; attempt < 3 && Date.now() < until; attempt++) {
    let res: Response
    try {
      res = await fetchWithin(until - Date.now(), 'Open Food Facts', url, { headers: { 'User-Agent': 'LascisBoard/1.0 (personal food tracker)' } })
    } catch {
      // OFF's "busy" 503 page has no CORS header, so the browser reports a failed request, not the 503: tried again.
      lastStatus = 503
      continue
    }
    lastStatus = res.status
    if (res.ok) {
      const json = await jsonOf('Open Food Facts', res) as { products?: Record<string, unknown>[] }
      return (json.products ?? [])
        .filter(p => containsEveryWord(namesAndBrand(p), q))
        .map(p => toProduct(p))
        .filter(p => p.name && p.calories != null)   // a food with no kcal is useless to log
        .slice(0, 15)
    }
    if (res.status !== 503 && res.status !== 429) break   // only retry the "busy" statuses
  }
  throw new Error(lastStatus === 503 || lastStatus === 429
    ? 'Open Food Facts is busy right now — try again in a moment'
    : `Food search failed (${lastStatus})`)
}

/** What a scan says when the code is not known, and when the look itself failed: one line for every scanner. */
export const BARCODE_UNKNOWN = 'Product not found in Open Food Facts'
export const barcodeTrouble = (e: unknown) => (e instanceof ServiceTrouble ? e.message : 'Barcode lookup failed — try again')

export async function lookupBarcode(code: string): Promise<BarcodeProduct | null> {
  const clean = code.replace(/\D/g, '')
  if (!clean) return null
  const fields = `product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,image_front_url,image_url,${SCORE_FIELDS}`
  const res = await fetchWithin(20_000, 'Open Food Facts', `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json?fields=${fields}`, {
    headers: { 'User-Agent': 'LascisBoard/1.0 (personal food tracker)' },
  })
  // 404 = Open Food Facts doesn't know the code; anything else is its own trouble, never "not found".
  if (res.status === 404) return null
  if (!res.ok) throw new ServiceTrouble('Open Food Facts is busy right now — try again in a moment')
  const json = await jsonOf('Open Food Facts', res) as { status?: number; product?: Record<string, unknown> }
  const p = json.product
  if (!p || json.status === 0) return null

  const n = (p.nutriments ?? {}) as Record<string, unknown>
  // Prefer kcal; fall back to kJ→kcal if only energy_100g (kJ) is present.
  let calories = num(n['energy-kcal_100g'])
  if (calories == null && typeof n['energy_100g'] === 'number') calories = num((n['energy_100g'] as number) / 4.184)

  const name = (p.product_name_en as string) || (p.product_name as string) || (p.brands as string) || clean
  const servingGrams = num(p.serving_quantity)

  return {
    code: clean,
    name: String(name).trim(),
    brand: (p.brands as string) || null,
    calories,
    protein_g: num(n['proteins_100g']),
    carbs_g:   num(n['carbohydrates_100g']),
    fat_g:     num(n['fat_100g']),
    sugar_g:   num(n['sugars_100g']),
    fiber_g:   num(n['fiber_100g']),
    serving_label: (p.serving_size as string) || null,
    serving_grams: servingGrams,
    image_url: (p.image_front_url as string) || (p.image_url as string) || null,
    scores: readFoodScores(p),
  }
}
