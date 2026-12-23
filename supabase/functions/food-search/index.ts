// food-search — proxies Kassalapp (kassal.app) so the API token stays
// server-side (KASSALAPP_API_KEY in Vault, never in the client). Returns
// Norwegian grocery products normalized to the app's per-100g BarcodeProduct
// shape. If the key isn't set it returns an empty list (the client falls back
// to Open Food Facts), so it's safe to deploy before the secret exists.
//
// Response shape and nutrition codes are confirmed against Kassalapp's own API
// page (kassal.app/api, the /products/ean example, checked 07.10.2026):
//   { data: Product | Product[] }, Product = { name, brand, image, ean,
//   current_price, nutrition: { code, display_name, amount, unit }[] }
// with codes energi_kcal ("Kalorier", kcal), energi_kj ("Energi", kj),
// fett_totalt, mettet_fett, karbohydrater, sukkerarter, protein, salt,
// kostfiber. The page doesn't state the basis, but its example values are the
// products' per-100 g label values (Grandiosa 975 kJ / 233 kcal), so amounts
// are read as per 100 g. Note "Energi" is the kJ row — energy is picked by
// code/unit, never by that label.
// Name-search results may omit nutrition (lighter projection) → macros null,
// the user fills/scans; the ean endpoint carries full nutrition.
//
// The ean endpoint answers { data: { ean, products: [<one row per store>],
// allergens, nutrition } } (docs example, 08.10.2026) — not a product — so the
// product fields come from its first store row and the nutrition from `data`.
//
// Shop's quick list (08.10.2026) adds two modes, same key:
//   { mode: 'grocery_search', search } → { products: [{ ean, name, brand, image,
//     price, store }] } — one row per EAN (`unique`), EAN-less rows left out, so
//     a pick can be priced at every chain.
//   { mode: 'grocery_prices', eans: [≤100] } → { prices: [{ ean, name, stores:
//     [{ code, name, price, checked }], history }] } — POST /products/prices-bulk
//     (`stores[].current_price` / `last_checked`, docs example). REMA 1000,
//     Kiwi and Coop have no current prices, but their old ones still come
//     back, often from 2024 (Kassalapp's FAQ, 10.11.2026): passed on as they
//     are, and the app leaves out a price not checked in 14 days. `history`
//     (22.12.2026) sums up 90 days of `price_history` from the same call
//     (the <grocery-history> block), or is null. Every chain row is checked
//     where it enters (`bulkStore`); when the 90-day answer is too big to
//     read, the call is made once more with one day and no history.
//   { mode: 'grocery_ean', ean } (10.11.2026) → { mode, products: [≤1 hit] } —
//     GET /products/ean/{ean} for a scanned barcode (the search matches names
//     only). The EAN must be 8–14 digits as sent, else 400 `bad_ean`; an
//     unknown one (404) is an empty list. Not tried live (no key).
//
// Every call to Kassalapp has a time limit and a size (23.12.2026; KASSAL_LIMITS,
// above the handler): 8 s for a search or a barcode, 30 s for the bulk prices,
// and every answer is read as a stream up to its mode's size, then given up. A
// failed call answers one of the function's own words (`errorWords`) — never
// the runtime's or Kassalapp's text. Every mode checks each row and field it
// passes on where it enters; a row that is no object is skipped.
//
// Every mode answers `error: 'monthly_quota_exceeded'` (22.12.2026) when
// Kassalapp says the month's quota is used up (the <kassal-quota> block): the
// app then says so, with the day it starts again, and stops asking.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'

// <supabase-keys>
// Supabase's new API keys (sb_secret_… / sb_publishable_…) arrive as JSON
// dictionaries keyed by name; the legacy JWT keys are the fallback until the
// owner switches them off (docs/backend/environment.md). Same in every
// function (scripts/verify-supabase-keys.cjs).
function supabaseKey(newVar: string, legacyVar: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(newVar) ?? '{}') as Record<string, unknown>
    const key = keys.default ?? Object.values(keys)[0]
    if (typeof key === 'string' && key) return key
  } catch { /* not set or not JSON: the legacy key */ }
  return Deno.env.get(legacyVar) ?? ''
}
const serviceKey = () => supabaseKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
const publishableKey = () => supabaseKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
// </supabase-keys>

// Owner lock (security audit 10.10.2026, migration 139): this function serves
// only the owner (HEVY_USER_ID) and accounts listed in app_allowed_users (for
// example a test account). The owner never needs the table, so the check also
// works before migration 139 is applied.
async function isAppUser(userId: string): Promise<boolean> {
  if (userId === Deno.env.get('HEVY_USER_ID')) return true
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data, error } = await admin.from('app_allowed_users').select('user_id').eq('user_id', userId).maybeSingle()
  return !error && !!data
}

const KASSAL = 'https://kassal.app/api/v1'

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// ── Food's product: a search row or a barcode's answer, per 100 g ────────────
// Every field is checked here, where it enters (23.12.2026), with the readers of
// the <grocery-ean> block below (`shortText`, `webPicture`, `objectRows`,
// `EAN_RE`): Food saves the code and the picture's link with a food it adds.
// Kassalapp's own examples come through exactly as before (verify-shop-quick §12).
// <food-product>

/** Nutrition rows read per product: Kassalapp has about a dozen codes (eight or nine in its examples). The rest is not read. */
const NUTRITION_ROWS_MAX = 60
/** The most 100 g of a food can hold — the bounds Ask AI's find_food reads the same rows with (`checkedPer100`). */
const KCAL_MAX = 950
const GRAMS_MAX = 100

/** A per-100 g figure: a number, or one written as text ("8.3", "8,3"), from 0 up to `max`, rounded to one decimal; else null. */
function per100(v: unknown, max: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+([.,]\d+)?\s*$/.test(v) ? Number(v.replace(',', '.')) : NaN
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 10) / 10 : null
}

/** A row's code, name or unit for matching: text in lower case, its first 100 characters; anything else is ''. */
const lower = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 100).toLowerCase() : '')

// nutrition[] = { code, display_name, amount, unit } (verified live, per 100g).
// Real codes: energi_kcal, energi_kj, protein, karbohydrater, fett_totalt,
// mettet_fett/enumettet_fett/flerumettet_fett, sukkerarter, kostfiber, salt.
// Match by EXACT code first (so fett_totalt ≠ mettet_fett), display-name
// substring as a resilient fallback (with an exclude list).
type NRow = Record<string, unknown>
function pick(rows: NRow[], codes: string[], subs: string[], exclude: string[] = []): number | null {
  let row = rows.find(n => codes.includes(lower(n.code)))
  if (!row) row = rows.find(n => {
    const label = lower(n.display_name ?? n.code)
    return subs.some(s => label.includes(s)) && !exclude.some(x => label.includes(x))
  })
  return row ? per100(row.amount, GRAMS_MAX) : null
}

// Energy → kcal. Prefer the energi_kcal / kcal-unit row; convert a kJ row only
// if that's all there is.
function energyKcal(rows: NRow[]): number | null {
  const kcal = rows.find(n => lower(n.code) === 'energi_kcal' || lower(n.unit).includes('kcal'))
  if (kcal) return per100(kcal.amount, KCAL_MAX)
  const kj = rows.find(n => lower(n.code) === 'energi_kj' || lower(n.unit).includes('kj'))
  const v = kj ? per100(kj.amount, KCAL_MAX * 4.184) : null
  return v == null ? null : Math.round((v / 4.184) * 10) / 10
}

/**
 * One product as Food gets it: the code only as an EAN of 8–14 digits of text (else ''), the name and the brand (the
 * vendor when it has none) as short text, each per-100 g figure only as an amount a food can hold (else null: the
 * owner fills it in), the picture only as a web link on a public host (`webPicture`).
 */
function normalize(item: Record<string, unknown>) {
  const nutr = objectRows(item.nutrition, NUTRITION_ROWS_MAX)
  const code = item.ean ?? item.gtin
  return {
    code: typeof code === 'string' && EAN_RE.test(code) ? code : '',
    name: shortText(item.name) ?? '',
    brand: shortText(item.brand ?? item.vendor),
    calories:  energyKcal(nutr),
    protein_g: pick(nutr, ['protein'], ['protein']),
    carbs_g:   pick(nutr, ['karbohydrater'], ['karbohydr', 'carbohydr']),
    fat_g:     pick(nutr, ['fett_totalt'], ['fett', 'fat'], ['mettet', 'umettet', 'saturat']),
    sugar_g:   pick(nutr, ['sukkerarter'], ['sukker', 'sugar']),
    fiber_g:   pick(nutr, ['kostfiber', 'fiber'], ['fiber', 'kostfiber']),
    serving_label: null,
    serving_grams: null,
    image_url: webPicture(item.image),
    source: 'kassalapp',
  }
}
// </food-product>

type Body = { search?: string; ean?: string; mode?: string; eans?: unknown }

// <kassal-quota>
// The month's quota (kassal.app/api/faq, read 22.12.2026; docs/integrations/kassalapp.md → Monthly quota): the free
// plan has 10 000 calls a calendar month, and from 01.01.2027 a call over it gets HTTP 429 with the error code
// `monthly_quota_exceeded` and a Retry-After header, until the quota starts again at midnight on the 1st, Norwegian
// time. A busy minute is a 429 too (60 calls a minute), so the code tells the two apart. Kassalapp documents the code,
// not where it sits in the answer, and no sample was read (no key in a development session). So the answer counts as
// "quota used up" only when it is JSON and one of its text VALUES is exactly the code — never when the code is merely
// somewhere in the text, where an answer that repeats the search words could put it — and never when what was asked
// itself holds the code. Anything else is "busy", as before. A stop also ends by itself after QUOTA_RECHECK_MS, so a
// wrong conclusion can never hold the lookups until the month's end.
const QUOTA_CODE = 'monthly_quota_exceeded'
const QUOTA_BODY_MAX = 4000
/**
 * A 429's body is read up to this many bytes, then given up (23.12.2026: it was read whole before its length was
 * looked at). A text of 4 000 characters is at most 12 000 bytes of UTF-8, so a longer body could never pass `saysQuota`.
 */
const QUOTA_BODY_BYTES = QUOTA_BODY_MAX * 3
/** A stop lasts at most this long (6 hours), then Kassalapp is asked once more: one refused call in a truly used-up month. */
const QUOTA_RECHECK_MS = 6 * 3_600_000

/** Lower-case letters only: the code is looked for in what was asked whatever was done to its case, spaces or underscores. */
const quotaLetters = (text: string): string => text.toLowerCase().replace(/[^a-z]/g, '')

/** What one request holds of the caller's own text: its path, decoded, and its body. */
function quotaAsked(path: unknown, body: unknown): string {
  let decoded = typeof path === 'string' ? path : ''
  try { decoded = decodeURIComponent(decoded) } catch { /* not decodable: as it is */ }
  return `${decoded} ${typeof body === 'string' ? body : ''}`
}

/** Whether a parsed JSON answer has a text value that is exactly the code: a value, never a key, never part of a longer text. */
function holdsQuotaCode(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value === QUOTA_CODE
  if (depth >= 4 || value === null || typeof value !== 'object') return false
  return Object.values(value as Record<string, unknown>).slice(0, 50).some(v => holdsQuotaCode(v, depth + 1))
}

/**
 * Whether a 429 says the month's quota is used up. `asked` is the request's own text (`quotaAsked`): a search for the
 * code's own words is never taken as the quota, whatever comes back.
 */
function saysQuota(body: unknown, asked: unknown): boolean {
  if (typeof body !== 'string' || body.length > QUOTA_BODY_MAX) return false
  if (typeof asked !== 'string' || quotaLetters(asked).includes(quotaLetters(QUOTA_CODE))) return false
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch { return false }
  return holdsQuotaCode(parsed)
}

/** The hour on Oslo's clock at an instant (0–23), or -1 when it cannot be read. */
function osloHour(at: number): number {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).find(p => p.type === 'hour')?.value
  return hour && /^\d{2}$/.test(hour) ? Number(hour) : -1
}

/** The instant the quota starts again: midnight on the 1st of the month after `now`, on Oslo's clock. */
function quotaResetAt(now: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit' }).formatToParts(new Date(now))
  const year = Number(parts.find(p => p.type === 'year')?.value), month = Number(parts.find(p => p.type === 'month')?.value)
  const utcMidnight = Number.isInteger(year) && month >= 1 && month <= 12 ? Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1) : NaN
  // No readable Oslo month: a day from now, so a wrong clock never stops the lookups for long.
  if (!Number.isFinite(utcMidnight)) return now + 86_400_000
  // Oslo is one hour ahead of UTC in winter and two in summer: the midnight there is the one whose Oslo hour reads 0.
  return [utcMidnight - 3_600_000, utcMidnight - 7_200_000].find(t => osloHour(t) === 0) ?? utcMidnight
}

/**
 * When Kassalapp may be asked again after a quota answer: the earliest of its Retry-After (seconds, or an HTTP date,
 * when that is a readable time after `now`), the reset, and QUOTA_RECHECK_MS from now. Never later than any of them.
 */
function quotaAskAgainAt(retryAfter: unknown, now: number): number {
  const latest = Math.min(quotaResetAt(now), now + QUOTA_RECHECK_MS)
  const text = typeof retryAfter === 'string' ? retryAfter.trim().slice(0, 40) : ''
  const at = /^\d{1,8}$/.test(text) ? now + Number(text) * 1000 : text ? Date.parse(text) : NaN
  return Number.isFinite(at) && at > now && at <= latest ? at : latest
}
// </kassal-quota>

// The quota answer is remembered while this copy of the function lives (six hours at most), so a used-up month is not
// asked again on every search; a new copy asks once and learns it again. Nothing is stored.
let quotaStopUntil = 0
const quotaError = () => Object.assign(new Error(QUOTA_CODE), { status: 429, quota: true })

/** An answer's text, read as it arrives and given up past `max` bytes: a wrong or hostile answer never fills the function's memory. */
async function textUpTo(r: Response, max: number): Promise<string> {
  const reader = r.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => { /* already closed */ })
      throw Object.assign(new Error('kassalapp too_large'), { tooLarge: true })
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const c of chunks) { all.set(c, at); at += c.byteLength }
  return new TextDecoder().decode(all)
}

/** What one call to Kassalapp may take: the bytes its answer is read up to, and the time for the whole call — the wait for the answer and the reading of it. */
type KassalLimits = { bytes: number; ms: number }

/** A failure in the function's own words — `kassalapp <status>`, `kassalapp too_large` and the like, or the quota's code — else null. */
function ownWords(e: unknown): string | null {
  const said = e instanceof Error ? e.message : ''
  return said === QUOTA_CODE || /^kassalapp [a-z0-9_]{1,20}$/.test(said) ? said : null
}

/** What a failed mode answers as its `error`: only our own words — never a runtime's or a parser's text, which can quote the address or the answer. */
const errorWords = (e: unknown): string => ownWords(e) ?? 'kassalapp failed'

/**
 * One call to Kassalapp, within its mode's limits (KASSAL_LIMITS). The time limit covers the whole call: ending a
 * fetch also ends the reading of its answer. A signal the caller passes is kept, beside the limit. Every answer is
 * read through `textUpTo`, a 429's only as far as the quota test can use it. What it throws is always our own words:
 * the quota's code, `kassalapp <status>`, `too_large`, `bad_answer`, `timeout` (the time limit was hit) or
 * `unreachable` (the request or the reading failed in any other way).
 */
async function kassal(path: string, key: string, limits: KassalLimits, init?: RequestInit): Promise<Record<string, unknown>> {
  if (Date.now() < quotaStopUntil) throw quotaError()
  const limit = AbortSignal.timeout(limits.ms)
  const signal = init?.signal ? AbortSignal.any([init.signal, limit]) : limit
  let text: string
  try {
    const r = await fetch(`${KASSAL}${path}`, {
      ...init,
      signal,
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    })
    if (r.status === 429 && saysQuota(await textUpTo(r, QUOTA_BODY_BYTES).catch(() => ''), quotaAsked(path, init?.body))) {
      quotaStopUntil = quotaAskAgainAt(r.headers.get('retry-after'), Date.now())
      throw quotaError()
    }
    // A refused answer's body is closed here, not left open until the time limit.
    if (!r.ok) { try { await r.body?.cancel() } catch { /* already closed */ } }
    if (!r.ok) throw Object.assign(new Error(`kassalapp ${r.status}`), { status: r.status })
    text = await textUpTo(r, limits.bytes)
  } catch (e) {
    if (ownWords(e)) throw e
    // The runtime's error (Deno's quotes the address): our own words for it. The cause stays on the error, never in an answer.
    throw new Error(limit.aborted ? 'kassalapp timeout' : 'kassalapp unreachable', { cause: e })
  }
  // Our own words for an answer that is no JSON object: a parser's message can quote the answer.
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('kassalapp bad_answer') }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('kassalapp bad_answer')
  return parsed as Record<string, unknown>
}

/**
 * One grocery search hit: the EAN, a picture and one store's price (the chain comparison comes from `grocery_prices`).
 * Checked where it enters (23.12.2026), as a barcode's hit is (`eanHit`): the EAN as digits (the handler keeps a hit
 * only with 8–14 of them), the name, brand and store as short text, the picture only as a web link on a public host,
 * the price only as an amount from 0 up to below PRICE_MAX.
 */
function groceryHit(item: Record<string, unknown>) {
  const priced = asObject(item.current_price)
  return {
    ean: typeof item.ean === 'string' || typeof item.ean === 'number' ? String(item.ean).replace(/\D/g, '') : '',
    name: shortText(item.name) ?? '',
    brand: shortText(item.brand),
    image: webPicture(item.image),
    price: amount(priced ? priced.price : item.current_price),
    store: shortText(asObject(item.store)?.name, 100),
  }
}

// ── grocery_ean (10.11.2026): a scanned barcode's product ──────────────────
// Shape from Kassalapp's own example of GET /products/ean/{ean} (kassal.app/api)
// and its OpenAPI spec (kassal.app/docs/api.json, ProductComparisonResource),
// both read 10.11.2026 — no live sample (no key in development):
//   { data: { ean: string | null, products: [{ name, brand, image,
//     store: { name, code, url, logo }, current_price: { price, unit_price,
//     date }, … }], allergens, nutrition, labels } }
// One product row per chain. The spec types `store` and `current_price` as a
// list of those objects (or null) where the example shows one object: both are
// read. Every field is checked here, where it enters. The block runs in
// scripts/verify-shop-quick.cjs against that example. Its readers (`shortText`,
// `webPicture`, `amount`, `asObject`, `objectRows`) also check the search's
// hits and Food's products (23.12.2026).
// <grocery-ean>

/** An EAN as it may go into Kassalapp's address: digits only, 8 to 14 of them (EAN-8, UPC-A, EAN-13, GTIN-14). */
const EAN_RE = /^\d{8,14}$/
const PICTURE_MAX = 2048

/** Text from Kassalapp: a string, trimmed and at most `max` characters, else null. */
function shortText(v: unknown, max = 300): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (!t) return null
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut
}

/**
 * A picture only as a web address on a public host name, made https (http: and "//cdn…" too), of up to
 * 2 048 characters — never a path, data: or javascript:, a user or password part, an IP address (v4 or v6),
 * localhost, a .local / .localhost name or a single-label host. The app's `groceryModel.webPicture`, mirrored.
 */
function webPicture(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > PICTURE_MAX || /\s/.test(s) || [...s].some(ch => ch < ' ' || ch === '\u007f')) return null
  let url: URL
  try { url = new URL(s.startsWith('//') ? `https:${s}` : s) } catch { return null }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host.includes('.') || host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null
  if (host === 'localhost' || /\.(local|localhost)$/.test(host)) return null
  url.protocol = 'https:'
  return url.href.length <= PICTURE_MAX ? url.href : null
}

const asObject = (v: unknown): Record<string, unknown> | null =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null)

/** An object, or the first object of a list (the spec's shape for `store` and `current_price`), else null. */
const oneObject = (v: unknown) => asObject(Array.isArray(v) ? v[0] : v)

/** A list's first `max` rows, those that are objects: text, a number, null or a list for a row is skipped, and what is no list has no rows. */
const objectRows = (v: unknown, max: number): Record<string, unknown>[] =>
  (Array.isArray(v) ? v.slice(0, max) : []).map(asObject).filter((r): r is Record<string, unknown> => r != null)

/** Product rows read from one barcode's answer — one per chain that lists it: more chains than Kassalapp follows. The rest is not read. */
const EAN_ROWS_MAX = 100

/** The most a grocery price may be (the app's `PRICE_MAX`): from 10 000 000 up it is a misread or hostile answer. */
const PRICE_MAX = 1e7

/** An amount: a number from 0 up to below `PRICE_MAX`, or such a number written as text ("72.90", "72,90"), else null. */
function amount(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+([.,]\d+)?\s*$/.test(v) ? Number(v.replace(',', '.')) : NaN
  return Number.isFinite(n) && n >= 0 && n < PRICE_MAX ? n : null
}

/** A chain's price row: its amount and its date when that reads as an ISO time. */
function eanPrice(v: unknown): { price: number | null; date: string | null } {
  const o = oneObject(v)
  const date = o && typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(o.date) ? o.date : null
  return { price: amount(o ? o.price : v), date }
}

/**
 * The product a barcode is, as one grocery hit: the EAN asked for (Kassalapp's
 * own spelling when it gives the same number, leading zeros aside — anything
 * else is no hit), the name, brand, price and chain of the row with the
 * newest price date (the first named row without dates), and that row's
 * picture, else the first web picture another chain gives.
 */
function eanHit(data: unknown, asked: string) {
  const d = asObject(data)
  if (!d || !EAN_RE.test(asked)) return null
  const key = (s: string) => s.replace(/^0+/, '')
  const given = typeof d.ean === 'string' && EAN_RE.test(d.ean) ? d.ean : null
  if (d.ean != null && (!given || key(given) !== key(asked))) return null
  const rows = objectRows(d.products, EAN_ROWS_MAX).filter(p => shortText(p.name) != null)
  if (!rows.length) return null
  const priced = rows.map(p => ({ p, ...eanPrice(p.current_price) }))
  const best = priced.reduce((a, b) => ((b.date ?? '') > (a.date ?? '') ? b : a), priced[0])
  return {
    ean: given ?? asked,
    name: shortText(best.p.name) as string,
    brand: shortText(best.p.brand),
    image: webPicture(best.p.image) ?? rows.map(p => webPicture(p.image)).find(Boolean) ?? null,
    price: best.price,
    store: shortText(oneObject(best.p.store)?.name, 100),
  }
}
// </grocery-ean>

// ── grocery_prices: 90 days of price history (22.12.2026) ──────────────────
// Shape from Kassalapp's own example of POST /products/prices-bulk (kassal.app/api,
// read 22.12.2026, saved as scripts/fixtures/kassalapp/prices-bulk-example.json)
// and its OpenAPI spec (BulkPriceHistoryPriceResource) — no live sample:
//   data[].price_history: [{ price: 89.9, date: "2026-10-23", store: "JOKER_NO" }, …]
// One row per day and chain (`aggregation: 'min'`: that day's lowest), written
// at every daily check, also when the price did not change (its FAQ). `days`
// takes at most 90 on the free plan, in the call the quick list already makes.
// Ninety days of every chain for up to 100 products are far too many rows for
// a phone, so the answer is a summary per product: over the days that have a
// price, each day's cheapest chain — the first such day, how many there are,
// the lowest (its latest day and chain), the highest and the usual one (the
// median). Every row is checked here, where it enters; the app decides the
// words (groceryModel.priceStory). Uses `asObject` and `amount` of the block
// above; scripts/verify-shop-quick.cjs runs both on that example.
// <grocery-history>

/** The longest history the free plan gives (kassal.app/api: "Maximum: 90 days (regular users)"). */
const HISTORY_DAYS = 90
/** History rows read per product: 90 days of 44 chains, more than Kassalapp follows. The rest is not read. */
const HISTORY_ROWS_MAX = 4000
/** Products read from one bulk answer: as many as one call may ask for. */
const HISTORY_PRODUCTS_MAX = 100
/** The bulk answer is read up to this size (8 MB): 100 products × 90 days × a dozen chains is about 6 MB. */
const BULK_BYTES_MAX = 8_000_000
const HISTORY_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const HISTORY_STORE_RE = /^[A-Z0-9_]{1,40}$/

/** A real calendar day written yyyy-mm-dd (never 2026-02-31), else null. */
function historyDay(v: unknown): string | null {
  if (typeof v !== 'string' || !HISTORY_DAY_RE.test(v)) return null
  const t = Date.parse(`${v}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null
}

/** Today on Oslo's calendar (yyyy-mm-dd): Kassalapp's days are Norway's. '' when it cannot be read. */
function osloToday(now: number): string {
  try {
    return historyDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))) ?? ''
  } catch {
    return ''
  }
}

const cents = (n: number): number => Math.round(n * 100) / 100

/**
 * The summary of one product's `price_history` for the 90 days up to `today` (yyyy-mm-dd, Oslo), or null when no row
 * can be used. A row counts only with an amount above 0, a real day inside the window and a chain code; a day after
 * today or before the window is skipped. Ties: the chain first in A–Z, so the answer never depends on the rows' order.
 */
function historySummary(rows: unknown, today: string) {
  if (!Array.isArray(rows) || !historyDay(today)) return null
  const first = new Date(Date.parse(`${today}T00:00:00Z`) - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10)
  const byDay = new Map<string, { price: number; store: string }>()
  for (const raw of rows.slice(0, HISTORY_ROWS_MAX)) {
    const r = asObject(raw)
    if (!r) continue
    const price = amount(r.price)
    const day = historyDay(r.date)
    const store = typeof r.store === 'string' && HISTORY_STORE_RE.test(r.store) ? r.store : null
    if (price == null || price <= 0 || !day || !store || day > today || day < first) continue
    const cur = byDay.get(day)
    if (!cur || price < cur.price || (price === cur.price && store < cur.store)) byDay.set(day, { price, store })
  }
  if (!byDay.size) return null
  const days = [...byDay.keys()].sort()
  let low = { day: days[0], ...byDay.get(days[0])! }
  let high = low.price
  for (const day of days) {
    const d = byDay.get(day)!
    // The latest day at the lowest price: "last this low on".
    if (d.price <= low.price) low = { day, ...d }
    if (d.price > high) high = d.price
  }
  const sorted = days.map(d => byDay.get(d)!.price).sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const usual = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return { from: days[0], days: days.length, low: { price: cents(low.price), day: low.day, store: low.store }, high: cents(high), usual: cents(usual) }
}

/** Chain rows read per product: far more chains than Kassalapp follows. The rest is not read. */
const STORES_MAX = 60
/** A check time as Kassalapp writes one ("2026-10-23T07:00:40.000000Z"): an ISO time of up to 40 characters that reads as a time, else null. */
function checkedAt(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/.test(v)) return null
  return Number.isFinite(Date.parse(v)) ? v : null
}

/**
 * One chain's row of a product (`stores[]`), checked where it enters: the chain's code (capitals, digits and _), its
 * display name as short text (the code when it has none), its price as an amount, its check time only in the shape of
 * one. A row that is no object, or has no code or no price, is no row.
 */
function bulkStore(v: unknown) {
  const s = asObject(v)
  if (!s) return null
  const code = typeof s.store === 'string' && HISTORY_STORE_RE.test(s.store) ? s.store : null
  const price = amount(s.current_price)
  if (!code || price == null) return null
  return { code, name: shortText(s.name, 100) ?? code, price, checked: checkedAt(s.last_checked) }
}

/**
 * The bulk answer's `data` as the app gets it: at most 100 products, each with an EAN of 8–14 digits (others are left
 * out), a name as short text, at most 60 checked chain rows, and the history's summary — none when `today` is null.
 */
function bulkPrices(data: unknown, today: string | null) {
  return (Array.isArray(data) ? data : []).slice(0, HISTORY_PRODUCTS_MAX).flatMap(raw => {
    const r = asObject(raw)
    const ean = r && typeof r.ean === 'string' && EAN_RE.test(r.ean) ? r.ean : null
    if (!r || !ean) return []
    const stores = (Array.isArray(r.stores) ? r.stores.slice(0, STORES_MAX) : []).map(bulkStore).filter((x): x is NonNullable<typeof x> => x != null)
    return [{ ean, name: shortText(r.name) ?? '', stores, history: today == null ? null : historySummary(r.price_history, today) }]
  })
}

/**
 * The quick list's prices from `ask(days)` — the one bulk call. Ninety days first; only when that answer was too big
 * to read (`tooLarge`, the 8 MB cap) the call is made once more with one day, and the prices come without a history:
 * a list too big for its history still shows its prices, as before 22.12.2026. Any other failure is passed on as it is
 * (the month's quota too), and the second call's failure is final.
 */
async function bulkWithFallback(ask: (days: number) => Promise<Record<string, unknown>>, today: string) {
  try {
    return bulkPrices((await ask(HISTORY_DAYS)).data, today)
  } catch (e) {
    if (!(e as { tooLarge?: boolean } | null)?.tooLarge) throw e
    return bulkPrices((await ask(1)).data, null)
  }
}
// </grocery-history>

// ── What each call to Kassalapp may take (23.12.2026) ──────────────────────
// Until this day only the bulk prices had a size, and no call had a time limit:
// a request Kassalapp never answered held the function until the platform
// ended it. No live sample (no key in development): the sizes come from
// Kassalapp's own examples (kassal.app/api, read 23.12.2026), where a search
// row is 2.1 kB and a barcode's chain row 1.2 kB, and from what a row can grow
// to — about 10 kB with 25 price records, long descriptions and labels.
//   search  GET /products — Shop's 12 rows, Food's 20: about 45 kB as the
//           example's rows, 200 kB at the most → read up to 1 MB. 8 s: a person
//           waits at the search box, and a hit later than that is no longer
//           the search being typed.
//   ean     GET /products/ean/{ean} — a scanned barcode, Food's { ean }: one
//           row per chain listing, 3.8 kB in the example with two chains,
//           about 0.5 MB if sixty listed it → read up to 2 MB. 8 s, as above.
//   bulk    POST /products/prices-bulk — up to 100 products × 90 days × every
//           chain, about 6 MB → read up to 8 MB (BULK_BYTES_MAX, as before).
//           30 s: megabytes to put together and send, for prices that arrive
//           behind a list already on screen. Each ask has its own 30 s (the
//           one-day ask after an answer too big to read, too).
// A call that hits its time limit answers `kassalapp timeout` and is NOT asked
// again — the bulk prices' one-day ask stays for an answer too big to read
// only (`bulkWithFallback`): size is the 90 days' doing and one day cures it,
// but a call that ran out of time looks the same whether the history or
// Kassalapp itself was slow, and asking a service that is not answering once
// more costs the owner more waiting and another call on the month's 10 000.
const KASSAL_LIMITS = {
  search: { bytes: 1_000_000, ms: 8_000 },
  ean: { bytes: 2_000_000, ms: 8_000 },
  bulk: { bytes: BULK_BYTES_MAX, ms: 30_000 },
} as const
/** Rows read from one search answer: the most a page of Kassalapp's search can hold (`size` is 100 at the most; 12 and 20 are asked for). */
const SEARCH_ROWS_MAX = 100

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  // Owner lock: platform JWT verification only proves "some project JWT"
  // (even the public anon key), so the caller is checked here too.
  const authHeader = req.headers.get('authorization') ?? ''
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data: { user } } = await admin.auth.getUser(authHeader.replace('Bearer ', ''))
  if (!user) return json({ error: 'Unauthorized' }, 401)
  if (!(await isAppUser(user.id))) return json({ error: 'forbidden' }, 403)
  const key = Deno.env.get('KASSALAPP_API_KEY')
  let body: Body = {}
  try { body = (asObject(await req.json()) ?? {}) as Body } catch { /* empty */ }

  if (body.mode === 'grocery_search') {
    if (!key) return json({ products: [], error: 'not_configured' })
    const q = String(body.search ?? '').trim()
    if (!q) return json({ products: [] })
    try {
      const j = await kassal(`/products?search=${encodeURIComponent(q)}&size=12&unique=true&exclude_without_ean=true`, key, KASSAL_LIMITS.search)
      return json({ products: objectRows(j.data, SEARCH_ROWS_MAX).map(groceryHit).filter(p => p.name && EAN_RE.test(p.ean)) })
    } catch (e) {
      return json({ products: [], error: errorWords(e) })
    }
  }

  // Answers carry the mode, so the app can tell this function from one deployed before it (whose `{ ean }` answer is Food's).
  if (body.mode === 'grocery_ean') {
    if (!key) return json({ mode: 'grocery_ean', products: [], error: 'not_configured' })
    // Checked as sent — never cleaned into shape: only 8–14 digits go into the address.
    const ean = typeof body.ean === 'string' ? body.ean : ''
    if (!EAN_RE.test(ean)) return json({ mode: 'grocery_ean', products: [], error: 'bad_ean' }, 400)
    try {
      const j = await kassal(`/products/ean/${ean}`, key, KASSAL_LIMITS.ean)
      const hit = eanHit(j.data, ean)
      return json({ mode: 'grocery_ean', products: hit ? [hit] : [] })
    } catch (e) {
      // An EAN Kassalapp doesn't know is "no product", not a failure.
      if ((e as { status?: number }).status === 404) return json({ mode: 'grocery_ean', products: [] })
      return json({ mode: 'grocery_ean', products: [], error: errorWords(e) })
    }
  }

  if (body.mode === 'grocery_prices') {
    if (!key) return json({ prices: [], error: 'not_configured' })
    const eans = [...new Set((Array.isArray(body.eans) ? body.eans : []).map(e => String(e).replace(/\D/g, '')).filter(e => e.length >= 8))].slice(0, 100)
    if (!eans.length) return json({ prices: [] })
    try {
      // One call, as before: today's price per chain, and 90 days of history with it (it was `days: 1`). Each ask goes
      // through kassal(), so the month's quota stop holds for the one-day ask of an answer too big to read as well —
      // and each has the bulk call's size and time. An ask that hits its time limit is final: no one-day ask after it.
      const ask = (days: number) => kassal('/products/prices-bulk', key, KASSAL_LIMITS.bulk, { method: 'POST', body: JSON.stringify({ eans, days, aggregation: 'min' }) })
      const prices = await bulkWithFallback(ask, osloToday(Date.now()))
      return json({ prices })
    } catch (e) {
      return json({ prices: [], error: errorWords(e) })
    }
  }

  if (!key) return json({ products: [], note: 'KASSALAPP_API_KEY not set' })
  try {
    if (body.ean) {
      const j = await kassal(`/products/ean/${encodeURIComponent(String(body.ean).replace(/\D/g, ''))}`, key, KASSAL_LIMITS.ean)
      // The product fields come from the first chain row, the EAN and the nutrition from `data` (the header's note).
      const data = asObject(j.data) ?? {}
      const first = objectRows(data.products, 1)[0] ?? data
      const product = normalize({ ...first, ean: data.ean ?? first.ean, nutrition: data.nutrition ?? first.nutrition })
      return json({ products: product.name ? [product] : [] })
    }
    const j = await kassal(`/products?search=${encodeURIComponent(body.search ?? '')}&size=20`, key, KASSAL_LIMITS.search)
    const items = Array.isArray(j.data) ? j.data : (j.data ? [j.data] : [])
    const products = objectRows(items, SEARCH_ROWS_MAX).map(normalize).filter(p => p.name)
    return json({ products })
  } catch (e) {
    return json({ products: [], error: errorWords(e) })
  }
})
