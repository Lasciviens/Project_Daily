// MET answers a product version that is being retired with status 203 instead of 200, and its Terms of Service say of
// that: "this should be logged and/or shown as a warning" (docs/integrations/met.md → Traps). The answer is still
// good and is used as ever; this file makes the notice known:
// - one line a product in the app's own error log (Developer → Errors) — at most one a day on a device, never one a
//   read — so the owner or the next session sees it;
// - the flag behind the weather details' quiet line ("MET is retiring this data version").
// A line names the product and nothing else: never an address, so never where the phone is. Pure and import-free
// (scripts/verify-weather-extras.cjs): the hooks hand it the app's logger. It loads on demand — with metExtras.ts, or
// when the forecast's own read sees a 203 — so Home's first download holds none of it.

/** The MET products the app reads, as name/version — what a 203 is about. */
export const MET_PRODUCTS = ['locationforecast/2.0', 'nowcast/2.0', 'metalerts/2.0', 'airqualityforecast/0.1'] as const
export type MetProduct = typeof MET_PRODUCTS[number]

/** The app's error log (`logError`), as this file needs it. */
export type MetLog = (message: string, context: { action: string; product: MetProduct }) => unknown

/** One device logs one product's notice at most this often (the log itself keeps two days). */
export const MET_NOTICE_EVERY_MS = 24 * 60 * 60_000

/** Where a device keeps when it last logged each product's notice: product names and times — nothing of the account. */
export const MET_NOTICE_KEY = 'lasci.met.retiring'

// The products that answered 203 since the page loaded, and those of them already looked at for the log.
const seen = new Set<MetProduct>()
const told = new Set<MetProduct>()

/** Whether MET has marked a product version the app reads as retiring, since the page loaded. */
export const metRetiring = (): boolean => seen.size > 0

/**
 * A product answered 203: remembered for this page. Only a product from the fixed list is taken — whatever else is
 * passed (an address, an answer's text) is dropped, so nothing but one of four constant names can reach the log.
 */
export function noteMetRetiring(product: MetProduct): void {
  if (MET_PRODUCTS.includes(product)) seen.add(product)
}

/** Whether this device logged `product` within the last day; if not, it notes that it does now. */
function loggedLately(product: MetProduct, now: number): boolean {
  try {
    // The device's note is input like any stored text: only a time under one of the four names is read back.
    const kept = JSON.parse(localStorage.getItem(MET_NOTICE_KEY) ?? 'null') as Record<string, unknown> | null
    const times: Partial<Record<MetProduct, number>> = {}
    for (const p of MET_PRODUCTS) {
      const at = kept && typeof kept === 'object' && Object.hasOwn(kept, p) ? kept[p] : null
      if (typeof at === 'number' && Number.isFinite(at)) times[p] = at
    }
    const last = times[product]
    if (last !== undefined && last <= now && now - last < MET_NOTICE_EVERY_MS) return true
    localStorage.setItem(MET_NOTICE_KEY, JSON.stringify({ ...times, [product]: now }))
  } catch { /* storage blocked or its text broken: the page's own memory still keeps it to one line a visit */ }
  return false
}

/**
 * Writes the notices not yet looked at on this page to the app's error log: one line a product, and none for a
 * product this device already logged within the last day. Called after a read, however often: a product is looked at
 * once a page.
 */
export function logMetRetiring(log: MetLog, now: number = Date.now()): void {
  for (const product of seen) {
    if (told.has(product)) continue
    told.add(product)
    if (!loggedLately(product, now)) void log(`MET is retiring ${product}: its answer came with status 203 (deprecated)`, { action: 'met_retiring', product })
  }
}
