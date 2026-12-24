// shop-price — Shop's price watch and its exchange rates (migration 137).
//
// 1. Prices. Reads the schema.org Product / Offer / AggregateOffer data that
//    shops and Prisjakt publish for search engines (Prisjakt: the lowest price,
//    the highest and how many shops; a shop page: its own price, a struck-out
//    "before" price and its return days). Prisjakt has no public API — this is
//    the page's public data, read at most once a day per item; it can stop
//    working if they change their pages or block servers, and a Cloudflare
//    check ("Just a moment…") is reported as `blocked`, never as a price. The
//    block between the <price-read> markers is a HAND MIRROR of
//    src/features/shop/priceRead.ts, and the <product-facts> block one of
//    src/features/shop/productFacts.ts (scripts/verify-shop-price-read.cjs
//    fails while either pair differs).
//    A Prisjakt page's schema.org figures mix new, refurbished and used
//    offers; its own offer list marks each one, so the price now is its new
//    offers only, and the cheapest used and refurbished ones are kept beside
//    it. Every watch and point says what its price covers (`condition`,
//    migration 188: new, mixed, unknown). A price of another kind than the
//    last one starts its own trend (no "↑ 9 525 since …" from a refurbished
//    price to a new one).
//    Each check upserts shop_price_watch (the last result; a failed check
//    keeps the last price read and says why) and, when a price was read, adds
//    one shop_price_points row — with the read's stock since migration 190
//    (in_stock: a shop's own page says it; null for Prisjakt's new offers),
//    so "back in stock" can be read from the history. It never writes
//    shop_items.
// 1b. Sites that may not be read. A link on a site in shop_site_policies
//    (migration 188: its terms forbid automated reading — finn.no, tise.com)
//    is never fetched — not by read, check or the sweep, not as a redirect
//    hop — and says so (status not_allowed: "finn.no doesn't let apps read
//    its pages"). The list is data, read on every request; when it can't be
//    read, nothing is fetched (fail closed).
// 1c. robots.txt, for every site. Before every page request — read, check,
//    the sweep and each redirect hop — the page's own robots.txt is read
//    (RFC 9309: the group for our product token LascisBoard, else `*`; the
//    longest matching pattern decides, Allow on a tie; path and query),
//    through the same guards as a page, 4 s, 512 KiB, kept in memory per
//    origin for 24 h. A path it disallows is not_allowed ("prisjakt.no asks
//    apps not to read this page"); a 4xx is no rules; a 5xx, a network
//    error or no answer in time is not read now (status error, "The site
//    didn't answer", kept 10 min), so the sweep tries again the next morning.
//    The parser is in the <price-read> block.
// 2. Rates. Norges Bank's daily rates to NOK (data.norges-bank.no, no key) for
//    the purchases, sales and extra costs still waiting for theirs: fetched,
//    cached in fx_rates_nok, then those rows are touched so the database's own
//    trigger fills them. The block between the <fx-norges-bank> markers is a
//    HAND MIRROR of src/features/shop/fxNorgesBank.ts
//    (scripts/verify-shop-owned.cjs checks it).
//
// Auth (verify_jwt OFF — the cron sends no JWT):
//   · a browser JWT, resolved with getUser (the trakt-api pattern), or
//   · the daily cron's `x-cron-secret: <SHOP_PRICE_CRON_SECRET>` (acts as
//     HEVY_USER_ID; only the `sweep` action).
//
// POST { action: 'read', url }          → { result }   a preview, nothing stored. No price: `reason`, in the
//                                                     app's words; a refused link: status not_allowed, `site`,
//                                                     `refusal` (terms | robots) and `reason` — never fetched.
//   The add sheet's facts come from the same read (the schema.org block, nothing more fetched): brand, the
//   model code (`mpn`/`model`, else a code in the name: modelFrom 'name'), the EAN (13 digits, check digit
//   verified), the offer's condition, return days, Prisjakt's product number and its spec rows. `check` and
//   the sweep store none of them.
// POST { action: 'check', ids: [≤ 10] } → { results }  the caller's own rows with a link
//   A read the owner starts reuses one from the last hour: `check` answers from a watch of the same link
//   checked under an hour ago (a refusal as itself; a failed check is tried again at once), and `read` and
//   `check` share the last hour's pages that answered, in memory (by account and exact link), so pasting a
//   link and saving it is one read. The answer says so (`reused`, `checkedAt`).
//   The sweep keeps its own rule (a link at most once in 20 h).
// POST { action: 'rates' }              → { rates }    fill the caller's pending rates
// POST { action: 'day_rates', pairs: [{ currency, day }] (≤ 60) }
//                                       → { rates: [{ currency, day, nok_per_unit }] }
//   the rates of given days for a chain being built (cached, else fetched
//   and cached); a day Norges Bank has not published is left out
// POST { action: 'sweep' }  (cron)      → { rates, checked, left, results }
//   rates first, then the due links: things to buy (a model only while its
//   general wish is open) and things you own that can still be returned —
//   no check in 20 h, oldest first, ≤ 40 per run, 1.5 s between two calls to
//   one host, stopping after 100 s (the rest wait for tomorrow). A link whose
//   last answer was a refusal (not_allowed) is not asked again while it is
//   unchanged; one whose last answer was a bot check (blocked) is asked again
//   on the 7th Oslo day after that check. Check now still tries, once an hour.
//
// Fetch safety is news-article's: http/https only, private hosts and names
// that resolve to one refused on every redirect hop (≤ 5), 8 s, 3 MB, text/html only.
// A listed site (1b) is refused on every hop too.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.1'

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

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const UA = 'Mozilla/5.0 (compatible; LascisBoard/1.0; +https://lasciviens.github.io/Project_Daily)'
const MAX_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 8000
const USER_LIMIT = 10
const SWEEP_LIMIT = 40
const DUE_HOURS = 20
/** A link whose last answer was a bot check is asked again by the sweep on the 7th Oslo day after (watchWords.ts says the same day). */
const BLOCKED_RETRY_DAYS = 7
const HOST_GAP_MS = 1500

function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = p
  if (a === 0 || a === 127 || a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 169 && b === 254) return true
  if (a === 198 && (b === 18 || b === 19)) return true    // benchmarking
  if (a >= 224) return true                                // multicast, reserved, broadcast
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function isPrivateHost(hostname: string): boolean {
  let h = hostname.toLowerCase().trim()
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1)
  // A trailing dot names the same host ("localhost.", "metadata.google.internal.").
  h = h.replace(/\.+$/, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) return true
  // IPv6 literal: refused outright. These fetchers read web pages by name, so an
  // IPv6 literal is never a real target — and the URL parser rewrites embedded
  // IPv4 ([::ffff:127.0.0.1] → [::ffff:7f00:1]), which a pattern check misses.
  if (h.includes(':')) return true
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return isPrivateIPv4(h)
  if (/^(0x[0-9a-f]+|\d+)$/.test(h)) return true
  return false
}

// An IPv6 address as its eight 16-bit groups (an embedded IPv4 tail too), or null.
function ipv6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0]
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (tail) {
    const q = tail.slice(1).map(Number)
    if (q.some(n => n > 255)) return null
    s = s.slice(0, tail.index) + `${((q[0] << 8) | q[1]).toString(16)}:${((q[2] << 8) | q[3]).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0
  const groups = [...head, ...Array(Math.max(fill, 0)).fill('0'), ...rest]
  if (fill < 0 || groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return groups.map(g => parseInt(g, 16))
}

// True for an IPv6 address a public web page never has: unspecified, loopback,
// IPv4-compatible/-mapped (judged by the IPv4 inside), NAT64, unique local
// (fd00:ec2::254 is AWS's metadata), link-local, site-local, multicast,
// documentation, Teredo, 6to4 around a private IPv4, discard.
function isPrivateIPv6(ip: string): boolean {
  const g = ipv6Groups(ip)
  if (!g) return true
  const v4 = (a: number, b: number) => `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return isPrivateIPv4(v4(g[6], g[7]))
  if (g.slice(0, 6).every(x => x === 0)) return true
  if (g[0] === 0x64 && g[1] === 0xff9b) return true
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return true
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return true
  if (g[0] === 0x2002) return isPrivateIPv4(v4(g[1], g[2]))
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true
  return false
}

// A public NAME can still point at a private address (127.0.0.1.nip.io,
// localtest.me, a record its owner points at 169.254.169.254), so every hop's
// name is resolved and refused when any A/AAAA answer is private (audit
// 28.10.2026). Fails closed on the answer: a name that doesn't resolve or a
// resolver error refuses the hop; "no record of this type" is not an error. A
// runtime with no DNS lookup to give (no Deno.resolveDns, or one it doesn't
// allow — PermissionDenied / NotCapable / NotSupported, or a stub) keeps the hostname check alone, as
// before: refusing there would refuse every link (Supabase's Edge Runtime is
// not confirmed to allow lookups). Only a timeout (the fetch's own signal) is
// passed on. fetch
// resolves the name again, so a rebinding name with a zero TTL can still
// change its answer in between — this closes the fixed names.
// Said once per instance, so the logs show whether the name check is on.
let noLookupSaid = false
function noLookupHere(why: string): false {
  if (!noLookupSaid) { noLookupSaid = true; console.warn(`resolvesToPrivate: no DNS lookup here (${why}) — hostname check only`) }
  return false
}

async function resolvesToPrivate(hostname: string, signal?: AbortSignal): Promise<boolean> {
  const h = hostname.toLowerCase().trim()
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return isPrivateIPv4(h)
  if (h.startsWith('[') || h.includes(':')) return true
  if (typeof Deno.resolveDns !== 'function') return noLookupHere('missing')
  let unavailable = ''
  const lookup = async (type: 'A' | 'AAAA'): Promise<string[] | null> => {
    try { return await Deno.resolveDns(h, type, { signal }) } catch (e) {
      const name = (e as Error)?.name
      if (name === 'AbortError') throw e
      if (name === 'PermissionDenied' || name === 'NotCapable' || name === 'NotSupported' || e instanceof TypeError) unavailable = name || 'TypeError'
      return e instanceof Deno.errors.NotFound ? [] : null
    }
  }
  try {
    const [a, aaaa] = await Promise.all([lookup('A'), lookup('AAAA')])
    if (unavailable) return noLookupHere(unavailable)
    if (!a || !aaaa || a.length + aaaa.length === 0) return true
    return a.some(ip => isPrivateIPv4(ip)) || aaaa.some(ip => isPrivateIPv6(ip))
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    return true
  }
}

class FetchError extends Error { constructor(public code: string, message: string) { super(message) } }
// What a site says no to, in the words the app shows (owner, 10.11.2026: plain words, "apps", never "robots rules").
/** A site as the owner knows it: its host without "www.". */
const siteName = (host: string) => host.toLowerCase().replace(/^www\./, '')
/** A link (or a redirect hop) on a site whose terms forbid automated reading: never fetched. */
class SiteRefused extends FetchError {
  readonly refusal = 'terms'
  constructor(public site: string) { super('not_allowed_site', `${site} doesn't let apps read its pages`) }
}
/** A page the site's own robots.txt doesn't let us read: never fetched. */
class RobotsRefused extends FetchError {
  readonly refusal = 'robots'
  constructor(public site: string) { super('not_allowed_robots', `${siteName(site)} asks apps not to read this page`) }
}

async function readCapped(res: Response, max = MAX_BYTES): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) { await reader.cancel(); break }
    chunks.push(value)
  }
  const out = new Uint8Array(Math.min(total, max))
  let off = 0
  for (const c of chunks) { out.set(c.subarray(0, out.length - off), off); off += c.length; if (off >= out.length) break }
  return out
}

function decode(bytes: Uint8Array, contentType: string | null): string {
  let charset = /charset=([\w-]+)/i.exec(contentType ?? '')?.[1]
  if (!charset) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
  }
  try { return new TextDecoder((charset ?? 'utf-8').toLowerCase()).decode(bytes) } catch { return new TextDecoder('utf-8').decode(bytes) }
}

const ROBOTS_MAX_BYTES = 512 * 1024
const ROBOTS_TIMEOUT_MS = 4000
const ROBOTS_KEEP_MS = 24 * 3600_000
const ROBOTS_RETRY_MS = 10 * 60_000
const robotsCache = new Map<string, { rules: RobotsRule[]; error: string | null; until: number }>()

/**
 * The robots.txt rules of a page's origin (its scheme, host and port), as our product token reads them,
 * from memory for up to 24 h. Fetched like a page — http/https only, no private host or name that resolves
 * to one, listed sites refused, on every redirect hop (≤ 5; more is "unavailable") — 4 s, 512 KiB. A 4xx is
 * no rules; a 5xx, a network error or no answer in time throws: the page is not read now (kept 10 min), said as a
 * page that didn't answer is ("The site didn't answer") — what the owner needs is that nothing was read now. So
 * does a file with more rules for us than ROBOTS_RULE_CAP ("The site's rules for apps are too long to read").
 */
async function robotsRulesFor(page: URL, listed: readonly string[]): Promise<RobotsRule[]> {
  const key = `${page.protocol}//${page.host}`
  const hit = robotsCache.get(key)
  if (hit && hit.until > Date.now()) {
    if (hit.error) throw new FetchError('robots_unavailable', hit.error)
    return hit.rules
  }
  const keep = (rules: RobotsRule[], error: string | null) => {
    robotsCache.delete(key)
    robotsCache.set(key, { rules, error, until: Date.now() + (error ? ROBOTS_RETRY_MS : ROBOTS_KEEP_MS) })
    if (robotsCache.size > 500) robotsCache.delete(robotsCache.keys().next().value as string)
    if (error) throw new FetchError('robots_unavailable', error)
    return rules
  }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ROBOTS_TIMEOUT_MS)
  try {
    let current = `${key}/robots.txt`
    for (let hop = 0; ; hop++) {
      const url = new URL(current)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return keep([], null)
      const site = listedSite(url.toString(), listed)
      if (site) throw new SiteRefused(site)
      if (url.username || url.password || isPrivateHost(url.hostname) || await resolvesToPrivate(url.hostname, ctl.signal)) {
        throw new FetchError('not_allowed', 'This address is not allowed')
      }
      const res = await fetch(url.toString(), { signal: ctl.signal, redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/plain,*/*;q=0.5' } })
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (location) {
        await res.body?.cancel()
        if (hop >= 5) return keep([], null)
        current = new URL(location, url).toString()
        continue
      }
      if (res.status >= 500) { await res.body?.cancel(); return keep([], `The site answered with an error (${res.status})`) }
      if (res.status >= 300) { await res.body?.cancel(); return keep([], null) }
      const rules = robotsRules(new TextDecoder('utf-8').decode(await readCapped(res, ROBOTS_MAX_BYTES)))
      // More rules for us than a robots.txt can sensibly hold: not read now, never "allowed".
      return keep(rules ?? [], rules ? null : 'The site\'s rules for apps are too long to read')
    }
  } catch (e) {
    if (e instanceof FetchError) throw e
    return keep([], (e as Error).name === 'AbortError' ? 'The site didn\'t answer in time' : 'The site didn\'t answer')
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The page's HTML; a 403/503 with a Cloudflare check comes back as HTML too, so the reader can say "blocked".
 * `listed`: the sites never to read (shop_site_policies) — checked on every hop before anything is asked of it;
 * then the hop's own robots.txt must allow its path.
 */
async function fetchPage(rawUrl: string, listed: readonly string[]): Promise<{ html: string; finalUrl: string }> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    let current = rawUrl
    for (let hop = 0; ; hop++) {
      let url: URL
      try { url = new URL(current) } catch { throw new FetchError('bad_url', 'Not a link') }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError('bad_url', 'Only http and https links can be read')
      const site = listedSite(url.toString(), listed)
      if (site) throw new SiteRefused(site)
      if (url.username || url.password || isPrivateHost(url.hostname) || await resolvesToPrivate(url.hostname, ctl.signal)) {
        throw new FetchError('not_allowed', 'This address is not allowed')
      }
      // A path + query longer than a kept link is never matched against robots rules nor read (status error).
      if ((url.pathname + url.search).length > MAX_PATH_CHARS) throw new FetchError('too_long', 'The link is too long to read')
      if (!robotsAllows(await robotsRulesFor(url, listed), url.pathname + url.search)) throw new RobotsRefused(url.hostname)
      const res = await fetch(url.toString(), {
        signal: ctl.signal,
        redirect: 'manual',
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'nb-NO,nb;q=0.9,en;q=0.8,tr;q=0.7' },
      })
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (location) {
        await res.body?.cancel()
        if (hop >= 5) throw new FetchError('upstream', 'The link redirects too many times')
        current = new URL(location, url).toString()
        continue
      }
      const type = res.headers.get('content-type')
      const html = type && !/text\/html|application\/xhtml/i.test(type) ? null : decode(await readCapped(res), type)
      if (html == null) { await res.body?.cancel(); throw new FetchError('not_html', 'The link is not a web page') }
      if (!res.ok && !isChallengePage(html)) throw new FetchError('upstream', `The site answered with an error (${res.status})`)
      return { html, finalUrl: url.toString() }
    }
  } catch (e) {
    if (e instanceof FetchError) throw e
    if ((e as Error).name === 'AbortError') throw new FetchError('timeout', 'The site didn\'t answer in time')
    throw new FetchError('upstream', 'The site didn\'t answer')
  } finally {
    clearTimeout(timer)
  }
}

// <product-facts>
/** The longest name kept (as Delete's Undo keeps it: 187's left(name, 300)); a longer one is looked at no further. */
export const NAME_MAX = 300

/**
 * An EAN (GTIN) as 13 digits: 8 to 14 digits as text or a number — a shorter one padded with zeros in front, as
 * Power's `gtin13` drops them ("195949822629", "45496321444"); a 14-digit one only with a leading 0 — and only when
 * its check digit holds and it isn't all zeros. Else null. A text longer than 20 characters is none.
 */
export function ean13(v: unknown): string | null {
  const s = typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : typeof v === 'string' && v.length <= 20 ? v.trim() : ''
  if (!/^\d{8,14}$/.test(s)) return null
  const d = s.length === 14 ? (s[0] === '0' ? s.slice(1) : '') : s.padStart(13, '0')
  if (!d || /^0+$/.test(d)) return null
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10 === Number(d[12]) ? d : null
}

/** A size or an amount, never a model code: "128GB", "9.5L", "2x5Ah", "825GB". */
const AMOUNT_WORD = /^\d+([.,]\d+)?(x\d+([.,]\d+)?)?[a-z]{0,4}$/i

/**
 * A model code inside a product's name — the last word of 5 to 24 letters, digits, "-" and "." with a letter and at
 * least two digits that isn't a size or an amount: "Makita DDF485RTJ (2x5Ah)" → DDF485RTJ, "LG C5 55" … (2025) -
 * OLED55C51LA" → OLED55C51LA, "Apple iPhone 16 128GB" → null. A guess, so the app says "check". A name longer than a
 * kept one (300) is none.
 */
export function modelInName(name: string | null): string | null {
  if (!name || name.length > NAME_MAX) return null
  let found: string | null = null
  for (const raw of name.split(/[\s,;:()[\]{}/\\"'”“«»+&|*!?]+/)) {
    const w = raw.replace(/^[.-]+|[.-]+$/g, '')
    if (w.length < 5 || w.length > 24 || !/^[A-Za-z0-9.-]+$/.test(w) || !/[A-Za-z]/.test(w) || (w.match(/\d/g) ?? []).length < 2) continue
    if (!AMOUNT_WORD.test(w)) found = w
  }
  return found
}

/** Whether a link is a Prisjakt product page: prisjakt.no or a subdomain, `/product.php` (or `/produkt.php`) with a number as `p`. */
export function isPrisjaktUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return /(^|\.)prisjakt\.no$/i.test(u.hostname) && /^\/(product|produkt)\.php$/i.test(u.pathname) && /^\d+$/.test(u.searchParams.get('p') ?? '')
  } catch { return false }
}

/** Prisjakt's product number on one of its product links (`p=13854649`), else null. */
export function prisjaktProduct(url: string): string | null {
  if (!isPrisjaktUrl(url)) return null
  const p = new URL(url).searchParams.get('p') ?? ''
  return /^\d{1,12}$/.test(p) ? p : null
}
// </product-facts>

// <price-read>
/** 'not_allowed': the link's site doesn't let apps read it — its terms (shop_site_policies, migration 188) or its robots.txt — never fetched. */
export type PriceReadStatus = 'ok' | 'no_price' | 'blocked' | 'not_allowed'

/**
 * What `low`, `high` and `offers` cover: 'new' — Prisjakt's own offer list,
 * new offers only; 'mixed' — Prisjakt's schema.org figures, read when its page
 * has no offer list (they mix new, refurbished and used offers); 'unknown' —
 * a shop's own page, which doesn't say.
 */
export type PriceCondition = 'new' | 'mixed' | 'unknown'

/** What an offer says the thing is (schema.org `itemCondition`). */
export type ItemCondition = 'new' | 'used' | 'refurbished' | 'damaged'

/** One specification row of the data block (`additionalProperty`): "Type" → "Over-ear hodetelefoner". */
export interface SpecRow { name: string; value: string }

export interface PriceRead {
  status: PriceReadStatus
  /** The product's name as the page gives it. */
  name: string | null
  image: string | null
  /** The data block's own brand (`brand.name`) — never guessed from the name or the link. */
  brand: string | null
  /** The EAN as 13 digits (gtin13, gtin …; a shorter one padded with zeros), only when its check digit holds. */
  ean: string | null
  /** The model code: the data block's `mpn` or `model` (`modelFrom: 'data'`), else a code inside the name (`'name'`: check it). */
  model: string | null
  modelFrom: 'data' | 'name' | null
  /** The offer's condition (`itemCondition`); Prisjakt: 'new' when the price is its new offers'. */
  itemCondition: ItemCondition | null
  /** Prisjakt's product number — the link's `p=` — on a Prisjakt product page, else null. */
  prisjaktId: string | null
  /** The data block's specification rows (`additionalProperty`, as Prisjakt publishes them), bounded (`specRows`). */
  specs: SpecRow[]
  /** The lowest price on the page (Prisjakt: the cheapest new offer). */
  low: number | null
  /** The highest offer (Prisjakt: the dearest new one) — equal to `low` for a single shop. */
  high: number | null
  /** How many shops sell it (Prisjakt: new), else null. */
  offers: number | null
  currency: string | null
  inStock: boolean | null
  /** The struck-through "before" price a shop shows beside a sale price (Elkjøp's StrikethroughPrice). */
  was: number | null
  /** The shop's own return window for everyone (not a members-only one), in days — "30-day open purchase". */
  returnDays: number | null
  /** What low, high and offers cover. */
  condition: PriceCondition
  /** The cheapest used offer in Prisjakt's offer list, else null (evidence for resale). */
  usedLow: number | null
  /** The cheapest refurbished offer in Prisjakt's offer list, else null. */
  refurbishedLow: number | null
  /**
   * Prisjakt's new offers, one per shop (its cheapest), cheapest first, at most NEW_OFFERS_MAX — for price match
   * (migration 191's shop_price_watch.new_offers); [] when its list has no new offer, null when no list was read.
   */
  newOffers: PriceNewOffer[] | null
  /** 'prisjakt' when the page is Prisjakt's (its host is prisjakt.no or a subdomain), else 'store'. */
  source: 'prisjakt' | 'store'
}

/** One shop's cheapest new offer in Prisjakt's own list (191's shape, checked again by shop_new_offers_ok). */
export interface PriceNewOffer {
  /** Prisjakt's number for the shop (the row's shopId). */
  shop_id: number
  /** The shop's name as the row gives it (its shop.name, ≤ 120 characters, one line), else null. */
  shop_name: string | null
  price: number
  currency: string
  /** InStock: true; OutOfStock, Backorder, PreOrder: false; anything else: null (not said). */
  in_stock: boolean | null
}

/** The most new offers kept (one per shop): 191's bound. */
export const NEW_OFFERS_MAX = 50
/** The longest shop name kept: 191's bound. */
export const SHOP_NAME_MAX = 120

type Json = Record<string, unknown>

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

function types(node: Json): string[] {
  const t = node['@type']
  return (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === 'string').map(x => x.replace(/^https?:\/\/schema\.org\//, ''))
}

/** The longest text read as a price: "kr 1 234 567,00" and the like are far shorter (a page's longer text is no price). */
const PRICE_TEXT_MAX = 64

/**
 * Parses "9 990,00", "9990.00", "kr 1.299,-", 2490 → a number, else null. A text longer than PRICE_TEXT_MAX is
 * none, before any pattern runs on it (80 000 dashes took 4.9 s through the trailing-dash pattern).
 */
export function parsePrice(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null
  if (typeof v !== 'string' || v.length > PRICE_TEXT_MAX) return null
  let s = v.replace(/[^\d.,-]/g, '').replace(/,-$/, '').replace(/-+$/, '')
  if (!/\d/.test(s)) return null
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.')
  if (lastComma > -1 && lastDot > -1) {
    // The later separator is the decimal one: "1.299,50" / "1,299.50".
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma > -1) {
    // "1299,50" is a decimal; "9,990" (three digits after) is a thousands mark.
    s = /,\d{3}$/.test(s) && s.indexOf(',') === lastComma ? s.replace(',', '') : s.replace(',', '.')
  } else if (lastDot > -1 && /\.\d{3}$/.test(s) && s.indexOf('.') !== lastDot) {
    s = s.replace(/\./g, '')
  } else if (lastDot > -1 && /^\d{1,3}\.\d{3}$/.test(s)) {
    // "9.990" in Norwegian is nine thousand nine hundred and ninety.
    s = s.replace('.', '')
  }
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Every JSON-LD node on the page, flattening arrays and `@graph`. One pass over the page: each `<script` tag, its
 * `>` and its `</script>` are found in turn, and the scan stops at the first tag that never ends or never closes —
 * one pattern over the whole page took 6.4 s on 256 KiB of unclosed "<script " (it rescanned the rest for each).
 */
export function jsonLdNodes(html: string): Json[] {
  const out: Json[] = []
  const open = /<script/gi, close = /<\/script>/gi
  for (let at = 0; ;) {
    open.lastIndex = at
    const tag = open.exec(html)
    if (!tag) break
    const tagEnd = html.indexOf('>', tag.index)
    if (tagEnd < 0) break
    close.lastIndex = tagEnd + 1
    const end = close.exec(html)
    if (!end) break
    at = end.index + end[0].length
    if (!/type\s*=\s*["']application\/ld\+json["']/i.test(html.slice(tag.index, tagEnd))) continue
    const raw = html.slice(tagEnd + 1, end.index).trim().replace(/^<!--/, '').replace(/-->$/, '').replace(/^\/\/<!\[CDATA\[/, '').replace(/\/\/\]\]>$/, '').trim()
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { continue }
    const stack: unknown[] = [parsed]
    while (stack.length) {
      const v = stack.pop()
      if (Array.isArray(v)) { stack.push(...v); continue }
      if (!isObj(v)) continue
      out.push(v)
      if (Array.isArray(v['@graph'])) stack.push(...(v['@graph'] as unknown[]))
    }
  }
  return out
}

function firstString(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null
  if (Array.isArray(v)) { for (const x of v) { const s = firstString(x); if (s) return s } return null }
  if (isObj(v)) return firstString(v.url ?? v.contentUrl ?? v['@id'] ?? v.name)
  return null
}

interface OfferSummary {
  low: number | null; high: number | null; count: number | null; currency: string | null; inStock: boolean | null
  was: number | null; returnDays: number | null; itemCondition: ItemCondition | null
}

/** The longest model code kept ("OLED55C54LA.AEU", "MYE73QN/A" are far shorter). */
const MODEL_MAX = 64

/** A model code as the data block gives it (`mpn`, `model` — text, or an object with a name): letters, digits, spaces and . / _ + - only, up to 64. */
function modelCode(v: unknown): string | null {
  const s = typeof v === 'string' ? v : isObj(v) && typeof v.name === 'string' ? v.name : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : ''
  if (!s || s.length > MODEL_MAX * 2) return null
  const t = s.trim()
  return t.length >= 2 && t.length <= MODEL_MAX && /^[\p{L}\p{N}][\p{L}\p{N} ./_+-]*$/u.test(t) ? t : null
}

/** What an offer's `itemCondition` names ("https://schema.org/NewCondition" → new), else null. */
function conditionOf(v: unknown): ItemCondition | null {
  const s = typeof v === 'string' ? v : isObj(v) ? firstString(v['@id'] ?? v.name) : null
  if (!s || s.length > 100) return null
  const m = /(New|Used|Refurbished|Damaged)Condition$/i.exec(s.trim())
  return m ? (m[1].toLowerCase() as ItemCondition) : null
}

/** The most specification rows kept, the properties looked at, and a row's longest name and value. */
const SPEC_ROWS_MAX = 30
const SPEC_SCAN_MAX = 200
const SPEC_NAME_MAX = 80
const SPEC_VALUE_MAX = 300

/** Zero-width and direction marks (U+200B–200F, U+202A–202E, U+2066–2069, U+FEFF): a page's text loses them, so it can't turn words around on screen. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** A specification's name or value as plain text (a number as written), control characters as spaces, invisible marks gone, cut to `max` — else ''. */
function specText(v: unknown, max: number): string {
  const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v.slice(0, max * 2) : ''
  const t = s.replace(INVISIBLE, '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim()
  return clippedTo(t, max)
}

/**
 * The data block's specification rows (schema.org `additionalProperty`, as Prisjakt publishes them). Prisjakt flattens
 * a list: a property with an empty value is the previous one's next value — `Funksjoner: Avtagbar kabel`, then
 * `Sammenleggbar` with "" reads "Funksjoner: Avtagbar kabel, Sammenleggbar". Bounded: the first 200 properties, 30
 * rows, a name of 80 characters and a value of 300 (a longer list stops growing), text and numbers only.
 */
export function specRows(v: unknown): SpecRow[] {
  const out: SpecRow[] = []
  if (!Array.isArray(v)) return out
  for (let i = 0; i < v.length && i < SPEC_SCAN_MAX; i++) {
    const p: unknown = v[i]
    if (!isObj(p)) continue
    const name = specText(p.name, SPEC_NAME_MAX)
    if (!name || (typeof p.value !== 'string' && typeof p.value !== 'number')) continue
    const value = specText(p.value, SPEC_VALUE_MAX)
    const last = out[out.length - 1]
    if (!value && last) {
      const joined = last.value ? `${last.value}, ${name}` : name
      if (joined.length <= SPEC_VALUE_MAX) last.value = joined
      continue
    }
    if (out.length >= SPEC_ROWS_MAX) break
    out.push({ name, value })
  }
  return out
}

const asList = (v: unknown): Json[] => (Array.isArray(v) ? v : v == null ? [] : [v]).filter(isObj)

/** A struck-through list price among an offer's price specifications ("was 14 999"). */
function wasPrice(o: Json): number | null {
  for (const spec of asList(o.priceSpecification)) {
    if (/Strikethrough|ListPrice|MSRP/i.test(String(spec.priceType ?? ''))) {
      const v = parsePrice(spec.price)
      if (v != null) return v
    }
  }
  return null
}

/** The shortest return window open to everyone (a members-only policy has `validForMemberTier`). */
function returnDays(o: Json): number | null {
  let best: number | null = null
  for (const p of asList(o.hasMerchantReturnPolicy)) {
    if (p.validForMemberTier) continue
    const d = typeof p.merchantReturnDays === 'number' ? p.merchantReturnDays : parsePrice(p.merchantReturnDays)
    if (d != null && d > 0 && d < 400) best = best == null ? d : Math.min(best, d)
  }
  return best
}

/** Offers that only a member / business may use are left out when public ones exist. */
function isPublic(o: Json): boolean {
  const t = o.eligibleCustomerType
  const s = JSON.stringify(t ?? '').toLowerCase()
  return !t || s.includes('public')
}

function offerSummary(offers: unknown): OfferSummary | null {
  const list = (Array.isArray(offers) ? offers : [offers]).filter(isObj)
  if (!list.length) return null
  const agg = list.find(o => types(o).includes('AggregateOffer'))
  if (agg) {
    const low = parsePrice(agg.lowPrice ?? agg.price)
    const high = parsePrice(agg.highPrice) ?? low
    const count = typeof agg.offerCount === 'number' ? agg.offerCount : parsePrice(agg.offerCount)
    return { low, high, count: count == null ? null : Math.round(count), currency: firstString(agg.priceCurrency), inStock: null, was: null, returnDays: null, itemCondition: null }
  }
  const pub = list.filter(isPublic)
  const pool = pub.length ? pub : list
  let best: { price: number; currency: string | null; inStock: boolean | null; offer: Json } | null = null
  let high: number | null = null
  for (const o of pool) {
    const spec = asList(o.priceSpecification)[0] ?? null
    const price = parsePrice(o.price ?? o.lowPrice ?? spec?.price)
    if (price == null) continue
    const avail = String(o.availability ?? '')
    const inStock = avail ? /InStock|LimitedAvailability|OnlineOnly|InStoreOnly/i.test(avail) : null
    const currency = firstString(o.priceCurrency ?? spec?.priceCurrency)
    if (!best || price < best.price) best = { price, currency, inStock, offer: o }
    high = high == null ? price : Math.max(high, price)
  }
  if (!best) return null
  const was = wasPrice(best.offer)
  return {
    low: best.price, high, count: null, currency: best.currency, inStock: best.inStock,
    was: was != null && was > best.price ? was : null,
    returnDays: returnDays(best.offer),
    itemCondition: conditionOf(best.offer.itemCondition),
  }
}

/**
 * A product group with no variant picked: the cheapest variant's price is the
 * group's low, the dearest its high, and the most shops any variant has its count
 * (the same shops sell several colours, so counts are never added up).
 */
function groupSummary(variants: Json[]): OfferSummary | null {
  let out: OfferSummary | null = null
  for (const v of variants) {
    const s = offerSummary(v.offers)
    if (s?.low == null) continue
    if (!out) { out = { ...s }; continue }
    if (s.low < (out.low ?? Infinity)) { out.low = s.low; out.currency = s.currency ?? out.currency }
    out.high = Math.max(out.high ?? s.low, s.high ?? s.low)
    out.count = s.count == null ? out.count : Math.max(out.count ?? 0, s.count)
  }
  return out
}

/** The variant a Prisjakt link names (`a-116257=Frost`), as `a-116257=frost`. */
function linkAttrs(pageUrl: string): string[] {
  try { return [...new URL(pageUrl).searchParams.entries()].filter(([k]) => /^a-\d+$/.test(k)).map(([k, v]) => `${k}=${v}`.toLowerCase()) } catch { return [] }
}

/** The Prisjakt variant the link points at (`a-116257=Frost`), matched on the variant's own url. */
function variantFor(variants: Json[], pageUrl: string): Json | null {
  const attrs = linkAttrs(pageUrl)
  if (!attrs.length) return null
  return variants.find(v => {
    const u = String(v.url ?? '').toLowerCase()
    let decoded = u
    try { decoded = decodeURIComponent(u) } catch { decoded = u }
    return attrs.every(a => decoded.includes(a) || u.includes(a))
  }) ?? null
}

/**
 * A bot check instead of the page: Cloudflare's "Just a moment…" /
 * "Attention Required!" (Prisjakt's search, Proshop) or a "Client Challenge"
 * (Clas Ohlson, seen 08.10.2026). Only the check itself carries these —
 * Cloudflare's `challenge-platform` script is on every Prisjakt page, real
 * ones included, so it proves nothing.
 */
export function isChallengePage(html: string): boolean {
  return /<title>\s*(Just a moment|Attention Required!|Client Challenge)/i.test(html) || /window\._cf_chl_opt|cf-browser-verification/i.test(html)
}

/**
 * The listed site a link is on — its host, or a subdomain of it ("m.finn.no"
 * is on finn.no) — out of `hosts` (shop_site_policies, migration 188), else
 * null. The most specific listed host wins.
 */
export function listedSite(url: string, hosts: readonly string[]): string | null {
  let host: string
  try { host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '') } catch { return null }
  let best: string | null = null
  for (const raw of hosts) {
    const h = String(raw).trim().toLowerCase().replace(/\.+$/, '')
    if (h && (host === h || host.endsWith(`.${h}`)) && (!best || h.length > best.length)) best = h
  }
  return best
}

/** One rule of a robots.txt group: allow or disallow the paths a pattern matches (`*` any characters, a final `$` the end). */
export interface RobotsRule { allow: boolean; pattern: string }

/** The product token our User-Agent names (`LascisBoard/1.0`): robots.txt's group for it applies, else its `*` group. */
export const ROBOTS_TOKEN = 'LascisBoard'

/** The most rules read for our token from one robots.txt: more is a file that can't be read (not read now), never "allowed". */
export const ROBOTS_RULE_CAP = 5000

/** Characters a URL may carry plain or percent-encoded alike (RFC 3986's unreserved ones): "%73" is "s". */
const ROBOTS_UNRESERVED = /^[A-Za-z0-9._~-]$/

/** Printable characters the URL parser percent-encodes in a path or a query: encoded on both sides, so a rule's `"` meets a link's `%22`. */
const ROBOTS_ENCODED = '"\'<>`{}'

/**
 * A robots.txt path, or a URL's path + query, in one form for comparing (RFC 9309 §2.2.2): an encoded unreserved
 * character decoded ("/%73earch" is "/search"), every other `%XX` kept, its hex in capitals ("%2F" stays "%2F"), and
 * spaces, controls, non-ASCII and the characters the URL parser encodes (`"` `'` `<` `>` `` ` `` `{` `}`)
 * percent-encoded as UTF-8 — the same on both sides, whichever way either was written.
 */
function robotsPath(s: string): string {
  let out = ''
  for (let i = 0; i < s.length;) {
    const hex = s[i] === '%' ? s.slice(i + 1, i + 3) : ''
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      const c = String.fromCharCode(parseInt(hex, 16))
      out += ROBOTS_UNRESERVED.test(c) ? c : `%${hex.toUpperCase()}`
      i += 3
      continue
    }
    const code = s.codePointAt(i) as number
    const ch = String.fromCodePoint(code)
    i += ch.length
    if (code > 0x20 && code < 0x7f && !ROBOTS_ENCODED.includes(ch)) out += ch
    else if (code < 0x80) out += `%${code.toString(16).toUpperCase().padStart(2, '0')}`
    else { try { out += encodeURIComponent(ch) } catch { out += '%EF%BF%BD' } }
  }
  return out
}

/**
 * The rules a robots.txt gives `token` (RFC 9309): the groups that name it (any case, a version after "/"
 * left out), else those for `*`, their rules combined; [] when there are none — nothing is disallowed. An
 * empty `Disallow:` disallows nothing. Rules before any user-agent line, and records robots.txt doesn't
 * define (Sitemap, Crawl-delay …), are left out and end no group. null when the groups for it hold more than
 * ROBOTS_RULE_CAP rules: such a file is not read (the page isn't read now) — dropping rules past a cap could
 * drop the one that refuses a page.
 */
export function robotsRules(text: string, token: string = ROBOTS_TOKEN): RobotsRule[] | null {
  type Group = { agents: string[]; rules: RobotsRule[]; ruled: boolean }
  const groups: Group[] = []
  let current: Group | null = null
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    const colon = line.indexOf(':')
    if (colon < 1) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (key === 'user-agent') {
      if (!current || current.ruled) { current = { agents: [], rules: [], ruled: false }; groups.push(current) }
      current.agents.push(value.split('/')[0].trim().toLowerCase())
    } else if ((key === 'allow' || key === 'disallow') && current) {
      current.ruled = true
      if (value) current.rules.push({ allow: key === 'allow', pattern: robotsPath(value) })
    }
  }
  const named = groups.filter(g => g.agents.includes(token.toLowerCase()))
  const chosen = named.length ? named : groups.filter(g => g.agents.includes('*'))
  const rules = chosen.flatMap(g => g.rules)
  return rules.length > ROBOTS_RULE_CAP ? null : rules
}

/**
 * Does robots `pattern` match `path` from its start (`*` any characters; a final `$` the end)? Leftmost-greedy over
 * the pieces between the `*`s: the first piece must start the path, each next one is found once, after where the
 * last one ended (for `*` alone the leftmost find is always a match if any is), and the last one must end the path
 * when the pattern ends in `$`. One search per piece — a two-pointer match that retried took a minute on 5 000
 * hostile rules and a 16 000-character path.
 */
function robotsMatch(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const pieces = (anchored ? pattern.slice(0, -1) : pattern).split('*')
  if (!path.startsWith(pieces[0])) return false
  let pos = pieces[0].length
  if (pieces.length === 1) return !anchored || pos === path.length
  for (let k = 1; k < pieces.length - 1; k++) {
    const at = path.indexOf(pieces[k], pos)
    if (at < 0) return false
    pos = at + pieces[k].length
  }
  const last = pieces[pieces.length - 1]
  return anchored ? path.length - last.length >= pos && path.endsWith(last) : path.indexOf(last, pos) >= 0
}

/** The longest path + query matched against robots rules and read (as a link is kept, 2 048 characters): a longer one is not read now. */
export const MAX_PATH_CHARS = 2048

/**
 * Whether robots rules let us read `pathAndQuery` (RFC 9309 §2.2.2): the longest matching pattern decides,
 * Allow wins a tie, no match is allowed, and /robots.txt itself always is.
 */
export function robotsAllows(rules: readonly RobotsRule[], pathAndQuery: string): boolean {
  const path = robotsPath(pathAndQuery || '/')
  if (path === '/robots.txt') return true
  let best: RobotsRule | null = null
  for (const r of rules) {
    if (!robotsMatch(r.pattern, path)) continue
    if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow)) best = r
  }
  return !best || best.allow
}

/**
 * The rows a Next.js page streams to React: every `self.__next_f.push([1, "…"])` chunk, decoded and joined in
 * order, then read row by row (`<hex id>:<data>` up to its newline). A row React sends by length —
 * `<id>:T<hex bytes>,<text>`, a string of 1 024 characters or more such as a user's review, sent raw, so its quotes
 * are real quotes and it could pass for the page's own data — is left out, and so are the binary rows sent the same
 * way; where the stream stops being rows, the rest is left out too.
 */
function nextFlight(html: string): string {
  const chunks: string[] = []
  const marker = 'self.__next_f.push([1,"'
  let at = html.indexOf(marker)
  while (at >= 0) {
    const start = at + marker.length - 1
    let end = start + 1
    while (end < html.length && html[end] !== '"') end += html[end] === '\\' ? 2 : 1
    if (end >= html.length) break
    try { const s: unknown = JSON.parse(html.slice(start, end + 1)); if (typeof s === 'string') chunks.push(s) } catch { /* not a JSON string: skipped */ }
    at = html.indexOf(marker, end)
  }
  return flightRows(chunks.join(''))
}

/** The row tags React's Flight stream sends by length (its client's list): `T` a long text, the others binary arrays. */
const FLIGHT_BY_LENGTH = 'TAOobUSsLlGgMmV'

const isHexCode = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)

/** The rows of a Flight stream that carry JSON, joined; a row sent by length is stepped over by its byte count. */
function flightRows(stream: string): string {
  const out: string[] = []
  let i = 0
  while (i < stream.length) {
    let j = i
    while (j < stream.length && isHexCode(stream.charCodeAt(j))) j++
    if (stream[j] !== ':') break
    if (j + 1 < stream.length && FLIGHT_BY_LENGTH.includes(stream[j + 1])) {
      let k = j + 2, bytes = 0
      while (k < stream.length && isHexCode(stream.charCodeAt(k)) && k - j < 11) { bytes = bytes * 16 + parseInt(stream[k], 16); k++ }
      if (stream[k] !== ',') break
      i = afterUtf8Bytes(stream, k + 1, bytes)
      continue
    }
    const nl = stream.indexOf('\n', j)
    const end = nl < 0 ? stream.length : nl + 1
    out.push(stream.slice(i, end))
    i = end
  }
  return out.join('')
}

/** Where `bytes` UTF-8 bytes from `at` end in a decoded string (React counts a row sent by length in bytes). */
function afterUtf8Bytes(s: string, at: number, bytes: number): number {
  let i = at
  for (let n = 0; n < bytes && i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++ }
    else n += 3
  }
  return i
}

/**
 * The JSON array or object that starts at text[start]: its value (undefined when there is none there, or it isn't
 * JSON) and the index after it — -1 when it never closes.
 */
function jsonAt(text: string, start: number): { value: unknown; end: number } {
  if (text[start] !== '[' && text[start] !== '{') return { value: undefined, end: start }
  let depth = 0
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
    } else if (ch === '[' || ch === '{') {
      depth++
    } else if ((ch === ']' || ch === '}') && --depth === 0) {
      let value: unknown
      try { value = JSON.parse(text.slice(start, i + 1)) } catch { value = undefined }
      return { value, end: i + 1 }
    }
  }
  return { value: undefined, end: -1 }
}

interface OfferRow {
  condition: string; price: number; currency: string | null; shop: string | null; variant: string | null
  shopId: number | null; shopName: string | null; inStock: boolean | null
}

/** A shop's name from an offer row, as a screen may show it: whitespace squeezed to one line, ≤ SHOP_NAME_MAX, no control, zero-width or direction characters left — else null. */
function shopNameOf(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 4 * SHOP_NAME_MAX) return null
  const name = v.replace(/[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g, ' ').trim()
  if ([...name].some(ch => { const c = ch.codePointAt(0) as number; return c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff })) return null
  return name && name.length <= SHOP_NAME_MAX ? name : null
}

/** Whether an offer row says the shop has it now. */
function stockOf(v: unknown): boolean | null {
  if (v === 'InStock') return true
  return v === 'OutOfStock' || v === 'Backorder' || v === 'PreOrder' ? false : null
}

/**
 * Prisjakt's own offer list for product `productId`: the `offerRows` its product page streams (one row per offer).
 * Every `"offerRows":` in the stream's rows is read, and a list counts only when it is the one list that holds this
 * product's offers — with none, or two (which is the page's own can't be told), only the page's schema.org figures
 * are known (null). A row of another product, or one without a condition or a price, is left out.
 */
function prisjaktOfferRows(html: string, productId: string): OfferRow[] | null {
  const flight = nextFlight(html)
  const key = '"offerRows":'
  let found: OfferRow[] | null = null
  for (let at = flight.indexOf(key); at >= 0;) {
    const list = jsonAt(flight, at + key.length)
    const mine = Array.isArray(list.value) ? productRows(list.value, productId) : []
    if (mine.length) {
      if (found) return null
      found = mine
    }
    // A list that never closes holds the rest of the stream; otherwise the next one is looked for after it.
    if (list.end < 0) break
    at = flight.indexOf(key, Math.max(list.end, at + key.length))
  }
  return found
}

/** The offer rows of product `productId` in one list, as read. */
function productRows(rows: unknown[], productId: string): OfferRow[] {
  const out: OfferRow[] = []
  for (const r of rows) {
    if (!isObj(r) || String(r.productId) !== productId || typeof r.condition !== 'string' || !isObj(r.price)) continue
    const price = parsePrice(r.price.amount)
    if (price == null) continue
    out.push({
      condition: r.condition.toLowerCase(), price, currency: firstString(r.price.currency)?.toUpperCase() ?? null,
      shop: r.shopId == null ? null : String(r.shopId),
      variant: /^\d+$/.test(String(r.variantId ?? '')) ? String(r.variantId) : null,
      shopId: typeof r.shopId === 'number' && Number.isSafeInteger(r.shopId) && r.shopId > 0 && r.shopId < 1e10 ? r.shopId : null,
      shopName: isObj(r.shop) ? shopNameOf(r.shop.name) : null,
      inStock: stockOf(r.stockStatus),
    })
  }
  return out
}

/**
 * The rows a link's price comes from: all of them, or — for a link that names
 * a variant (a colour) — that variant's, known only when the page lists one
 * variant (a row doesn't say its colour); null when that can't be told.
 */
function offersFor(rows: OfferRow[], pageUrl: string): OfferRow[] | null {
  if (!rows.length || !linkAttrs(pageUrl).length) return rows
  const variants = new Set(rows.map(r => r.variant).filter(v => v != null))
  return variants.size === 1 ? rows.filter(r => r.variant != null) : null
}

/** The new offers' low, high and shops, and the cheapest used and refurbished offer. */
function byCondition(rows: OfferRow[]): { low: number | null; high: number | null; offers: number | null; currency: string | null; usedLow: number | null; refurbishedLow: number | null } {
  const cheapest = (c: string): OfferRow | null => rows.filter(r => r.condition === c).reduce<OfferRow | null>((m, r) => (!m || r.price < m.price ? r : m), null)
  const fresh = rows.filter(r => r.condition === 'new')
  const best = cheapest('new')
  return {
    low: best?.price ?? null,
    high: fresh.length ? fresh.reduce((m, r) => Math.max(m, r.price), 0) : null,
    offers: fresh.length ? new Set(fresh.map((r, i) => r.shop ?? `row ${i}`)).size : null,
    currency: best?.currency ?? rows[0]?.currency ?? null,
    usedLow: cheapest('used')?.price ?? null,
    refurbishedLow: cheapest('refurbished')?.price ?? null,
  }
}

/** Each shop's cheapest new offer with a shop number, a price below a billion and a currency, cheapest first (a tie by shop), at most NEW_OFFERS_MAX. */
function newOffersOf(rows: OfferRow[]): PriceNewOffer[] {
  const best = new Map<number, OfferRow & { shopId: number; currency: string }>()
  for (const r of rows) {
    if (r.condition !== 'new' || r.shopId === null || currencyCode(r.currency) === null || !(r.price >= 0 && r.price < 1e9)) continue
    const had = best.get(r.shopId)
    if (!had || r.price < had.price) best.set(r.shopId, r as OfferRow & { shopId: number; currency: string })
  }
  return [...best.values()].sort((a, b) => a.price - b.price || a.shopId - b.shopId).slice(0, NEW_OFFERS_MAX)
    .map(r => ({ shop_id: r.shopId, shop_name: r.shopName, price: r.price, currency: r.currency, in_stock: r.inStock }))
}

/** The price a product page shows, or why there is none. */
export function readPrice(html: string, pageUrl: string): PriceRead {
  const source: PriceRead['source'] = isPrisjaktHost(pageUrl) ? 'prisjakt' : 'store'
  const empty: PriceRead = {
    status: 'no_price', name: null, image: null, brand: null, ean: null, model: null, modelFrom: null, itemCondition: null,
    prisjaktId: prisjaktProduct(pageUrl), specs: [], low: null, high: null, offers: null, currency: null, inStock: null,
    was: null, returnDays: null, condition: source === 'prisjakt' ? 'mixed' : 'unknown', usedLow: null, refurbishedLow: null, newOffers: null, source,
  }
  if (isChallengePage(html)) return { ...empty, status: 'blocked' }
  const fromSchema = withModel(keptText(schemaPrice(html, pageUrl, empty)))
  const product = empty.prisjaktId
  const rows = product ? prisjaktOfferRows(html, product) : null
  const scope = rows ? offersFor(rows, pageUrl) : null
  if (!scope) return fromSchema
  const c = byCondition(scope)
  return {
    ...fromSchema, status: c.low != null ? 'ok' : 'no_price', low: c.low, high: c.high, offers: c.offers,
    currency: currencyCode(c.currency) ?? fromSchema.currency, inStock: null, was: null, returnDays: null,
    condition: 'new', usedLow: c.usedLow, refurbishedLow: c.refurbishedLow, newOffers: newOffersOf(scope),
    // The price is the cheapest new offer's, so the thing priced is a new one; without a new offer, none is.
    itemCondition: c.low != null ? 'new' : null,
  }
}

/** A page whose data block names no model: a code inside its name, if there is one (to check). */
function withModel(r: PriceRead): PriceRead {
  if (r.model) return r
  const inName = modelInName(r.name)
  return inName ? { ...r, model: inName, modelFrom: 'name' } : r
}

/** Whether a page is Prisjakt's own: its host is prisjakt.no or a subdomain of it — never a shop's link that only names it (`utm_source=prisjakt.no`). */
function isPrisjaktHost(url: string): boolean {
  try { return /(^|\.)prisjakt\.no$/.test(new URL(url).hostname.toLowerCase().replace(/\.+$/, '')) } catch { return false }
}

/** The longest picture link kept (as Delete's Undo keeps it: shop_web_link); a name's is NAME_MAX (300, productFacts). */
const IMAGE_MAX = 2048

/** A page's text as a watch may keep it: a name or brand of up to 300 characters, a picture only as a web link of up to 2 048, a currency only as three capitals — else none. */
function keptText(r: PriceRead): PriceRead {
  return { ...r, name: clipped(r.name), brand: clipped(r.brand), image: webImage(r.image), currency: currencyCode(r.currency) }
}

function clipped(s: string | null): string | null {
  return s == null ? s : clippedTo(s.replace(INVISIBLE, ''), NAME_MAX)
}

/** `s` cut to `max` characters, never inside a pair of surrogates (an emoji). */
function clippedTo(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max)
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut
}

/** A picture's link when it is a web address ("//cdn…" made https), else null — never a path, a data: or javascript: link. */
function webImage(s: string | null): string | null {
  const v = (s ?? '').trim()
  if (!v || v.length > IMAGE_MAX || /\s/.test(v) || [...v].some(ch => ch < ' ' || ch === '\u007f')) return null
  if (/^https?:\/\/[^/?#]+/i.test(v)) return v
  return /^\/\/[^/?#]+/.test(v) ? `https:${v}` : null
}

const currencyCode = (s: string | null): string | null => (s != null && /^[A-Z]{3}$/.test(s) ? s : null)

/** What the page's schema.org data says: a product's (or the linked variant's) offers. */
function schemaPrice(html: string, pageUrl: string, empty: PriceRead): PriceRead {
  const nodes = jsonLdNodes(html)
  const products = nodes.filter(n => { const t = types(n); return t.includes('Product') || t.includes('ProductGroup') })
  for (const p of products) {
    const variants = Array.isArray(p.hasVariant) ? (p.hasVariant as unknown[]).filter(isObj) : []
    const picked = variants.length ? variantFor(variants, pageUrl) : null
    let summary: OfferSummary | null = null
    let from: Json = p
    if (picked) { summary = offerSummary(picked.offers); from = picked }
    if (!summary) summary = offerSummary(p.offers)
    if (!summary && variants.length) summary = groupSummary(variants)
    const brand = isObj(p.brand) ? firstString(p.brand.name) : firstString(p.brand)
    // The first code that is an EAN (a page may give gtin13 and gtin both); a code whose check digit fails is none.
    const ean = [from.gtin13, from.gtin, p.gtin13, p.gtin, p.gtin12, p.gtin14, p.gtin8].map(ean13).find(e => e != null) ?? null
    const model = modelCode(from.mpn) ?? modelCode(p.mpn) ?? modelCode(from.model) ?? modelCode(p.model)
    const result: PriceRead = {
      ...empty,
      name: firstString(from.name) ?? firstString(p.name),
      image: firstString(from.image) ?? firstString(p.image),
      brand,
      ean,
      model,
      modelFrom: model ? 'data' : null,
      itemCondition: conditionOf(from.itemCondition) ?? conditionOf(p.itemCondition),
      specs: specRows(Array.isArray(from.additionalProperty) ? from.additionalProperty : p.additionalProperty),
    }
    if (summary?.low != null) {
      return {
        ...result, status: 'ok', low: summary.low, high: summary.high, offers: summary.count,
        currency: summary.currency?.toUpperCase() ?? null, inStock: summary.inStock, was: summary.was, returnDays: summary.returnDays,
        itemCondition: summary.itemCondition ?? result.itemCondition,
      }
    }
    if (result.name) return result
  }
  return empty
}
// </price-read>

// <fx-norges-bank>
export const NB_CURRENCIES = ['TRY', 'EUR', 'USD'] as const

/** The query for every currency we need over a range of days (yyyy-mm-dd). */
export function norgesBankUrl(from: string, to: string, currencies: readonly string[] = NB_CURRENCIES): string {
  const list = currencies.filter(c => (NB_CURRENCIES as readonly string[]).includes(c))
  return `https://data.norges-bank.no/api/data/EXR/B.${(list.length ? list : NB_CURRENCIES).join('+')}.NOK.SP?format=sdmx-json&startPeriod=${from}&endPeriod=${to}&locale=en`
}

export interface NbRate { currency: string; day: string; nokPerUnit: number }

type J = Record<string, unknown>
const obj = (v: unknown): J => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as J : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Every published rate in a Norges Bank SDMX-JSON answer, as NOK per ONE unit (TRY's per-100 quote divided). */
export function parseNorgesBank(json: unknown): NbRate[] {
  const data = obj(obj(json).data)
  const structure = obj(data.structure)
  const dims = obj(structure.dimensions)
  const seriesDims = arr(dims.series).map(obj)
  const timeValues = arr(obj(arr(dims.observation)[0]).values).map(v => String(obj(v).id ?? ''))
  const baseIdx = seriesDims.findIndex(d => d.id === 'BASE_CUR')
  const quoteIdx = seriesDims.findIndex(d => d.id === 'QUOTE_CUR')
  const seriesAttrs = arr(obj(structure.attributes).series).map(obj)
  const multIdx = seriesAttrs.findIndex(a => a.id === 'UNIT_MULT')
  const out: NbRate[] = []
  const sets = arr(data.dataSets)
  for (const [key, raw] of Object.entries(obj(obj(sets[0]).series))) {
    const parts = key.split(':').map(Number)
    const base = String(obj(arr(seriesDims[baseIdx]?.values)[parts[baseIdx]]).id ?? '')
    const quote = quoteIdx >= 0 ? String(obj(arr(seriesDims[quoteIdx]?.values)[parts[quoteIdx]]).id ?? '') : 'NOK'
    if (!base || quote !== 'NOK') continue
    const s = obj(raw)
    const attrIdx = arr(s.attributes)[multIdx]
    const multRaw = multIdx >= 0 && typeof attrIdx === 'number' ? obj(arr(seriesAttrs[multIdx].values)[attrIdx]).id : '0'
    const mult = Math.pow(10, Number(multRaw ?? 0) || 0)
    for (const [t, o] of Object.entries(obj(s.observations))) {
      const day = timeValues[Number(t)]
      const value = Number(String(arr(o)[0] ?? '').replace(',', '.'))
      if (!day || !Number.isFinite(value) || value <= 0) continue
      out.push({ currency: base, day, nokPerUnit: value / mult })
    }
  }
  return out.sort((a, b) => a.currency.localeCompare(b.currency) || a.day.localeCompare(b.day))
}

function addDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}
const isWeekend = (day: string) => { const [y, m, d] = day.split('-').map(Number); const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w === 0 || w === 6 }

export interface CalendarRate { day: string; currency: string; nok_per_unit: number; rate_day: string }

/**
 * One rate per calendar day from `from` to `to`: a business day its own, any
 * other day the last business day's before it. A day after the last published
 * one is filled only across a weekend — a weekday may simply not be published
 * yet (or be a holiday the next answer will show), so it waits.
 */
export function calendarRates(rates: readonly NbRate[], from: string, to: string): CalendarRate[] {
  const out: CalendarRate[] = []
  const byCur = new Map<string, NbRate[]>()
  for (const r of rates) byCur.set(r.currency, [...(byCur.get(r.currency) ?? []), r])
  for (const [currency, list] of byCur) {
    list.sort((a, b) => a.day.localeCompare(b.day))
    const lastPublished = list[list.length - 1].day
    let k = -1
    for (let day = from; day <= to; day = addDay(day, 1)) {
      while (k + 1 < list.length && list[k + 1].day <= day) k++
      if (k < 0) continue
      if (day > lastPublished) {
        let ok = true
        for (let d = addDay(lastPublished, 1); d <= day; d = addDay(d, 1)) if (!isWeekend(d)) { ok = false; break }
        if (!ok) continue
      }
      out.push({ day, currency, nok_per_unit: list[k].nokPerUnit, rate_day: list[k].day })
    }
  }
  return out
}
// </fx-norges-bank>

type Item = { id: string; url: string | null }
type Watch = {
  item_id: string; url: string | null; checked_at: string; status: string; error: string | null; source: string | null
  name: string | null; image: string | null; low: number | null; high: number | null; offers: number | null
  currency: string | null; in_stock: boolean | null; was: number | null; return_days: number | null
  last_ok_at: string | null; prev_low: number | null; prev_at: string | null
  condition: PriceCondition | null; used_low: number | null; refurbished_low: number | null
  new_offers: PriceNewOffer[] | null
}

interface CheckOutcome {
  id: string
  status: PriceReadStatus | 'error'
  low: number | null
  currency: string | null
  error?: string
  /** True when no new read was made: the answer is a read from the last hour, of `checkedAt`. */
  reused?: boolean
  checkedAt?: string
}

const WATCH_COLUMNS = 'item_id, url, checked_at, status, error, source, name, image, low, high, offers, currency, in_stock, was, return_days, last_ok_at, prev_low, prev_at, condition, used_low, refurbished_low, new_offers'
const POINTS_KEEP_DAYS = 730
const SWEEP_BUDGET_MS = 100_000
const NOT_MIGRATED = 'Apply migration 137 first'
const missingTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|Could not find the table/i.test(e.message ?? ''))

const lastByHost = new Map<string, number>()

/**
 * A link the owner reads again within this long is answered from the last read: the owner's limit (10.11.2026)
 * — what the owner starts (a paste, a save, Check now) reads a page at most once an hour.
 */
const REUSE_MS = 3600_000
const recentReads = new Map<string, { read: PriceRead & { finalUrl: string }; at: number }>()

/**
 * The link's read: one from the last hour by the same account (a paste preview, a check), else a new one.
 * A listed site is refused first, whatever is remembered.
 */
async function readOnce(userId: string, url: string, listed: readonly string[]): Promise<{ read: PriceRead & { finalUrl: string }; at: number; reused: boolean }> {
  const site = listedSite(url, listed)
  if (site) throw new SiteRefused(site)
  const key = `${userId}\n${url}`
  const hit = recentReads.get(key)
  if (hit && Date.now() - hit.at < REUSE_MS) return { ...hit, reused: true }
  const read = await politeRead(url, listed)
  const at = Date.now()
  recentReads.delete(key)
  recentReads.set(key, { read, at })
  if (recentReads.size > 200) recentReads.delete(recentReads.keys().next().value as string)
  return { read, at, reused: false }
}

async function politeRead(url: string, listed: readonly string[]): Promise<PriceRead & { finalUrl: string }> {
  const site = listedSite(url, listed)
  if (site) throw new SiteRefused(site)
  let host = ''
  try { host = new URL(url).hostname } catch { /* checked by fetchPage */ }
  const last = lastByHost.get(host) ?? 0
  const wait = last + HOST_GAP_MS - Date.now()
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastByHost.set(host, Date.now())
  const { html, finalUrl } = await fetchPage(url, listed)
  return { ...readPrice(html, finalUrl), finalUrl }
}

/**
 * The sites never to read (shop_site_policies, migration 188), as hosts. Throws when the list can't be read,
 * so the caller fetches nothing (fail closed).
 */
async function listedSites(supabase: SupabaseClient): Promise<string[]> {
  // Every row, page by page (PostgREST answers at most 1 000 a time): a list cut short would read a listed site.
  const hosts: string[] = []
  for (let from = 0; ; from += PAGE) {
    // A list that never ends (50 000 sites) is not one: nothing is fetched.
    if (from >= 50 * PAGE) throw new FetchError('site_rules', 'Couldn\'t check which sites let apps read them — nothing was read')
    const { data, error } = await supabase.from('shop_site_policies').select('host').eq('no_automated_reading', true)
      .order('host', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw new FetchError('site_rules', missingTable(error) ? 'Apply migration 188 first' : 'Couldn\'t check which sites let apps read them — nothing was read')
    const rows = (data ?? []) as { host: string }[]
    hosts.push(...rows.map(r => r.host).filter(h => typeof h === 'string' && h.length > 0))
    if (rows.length < PAGE) return hosts
  }
}

/** What a read says about a link on a listed site: nothing was fetched. */
function notAllowedRead(url: string): PriceRead {
  return {
    status: 'not_allowed', name: null, image: null, brand: null, ean: null, model: null, modelFrom: null, itemCondition: null,
    prisjaktId: null, specs: [], low: null, high: null, offers: null, currency: null,
    inStock: null, was: null, returnDays: null, condition: 'unknown', usedLow: null, refurbishedLow: null, newOffers: null,
    source: isPrisjaktUrl(url) ? 'prisjakt' : 'store',
  }
}

/**
 * Why a page that answered gave no price, in the words the app shows (the watch's error, the paste preview's
 * note): a bot check, Prisjakt's offer list without a new offer, or a page without a price.
 */
function noPriceReason(read: PriceRead & { finalUrl: string }): string {
  if (read.status === 'blocked') {
    let host = ''
    try { host = new URL(read.finalUrl).hostname } catch { /* a read always has its link */ }
    return `${host ? siteName(host) : 'The site'} blocks apps with a browser check`
  }
  if (read.condition === 'new') return read.usedLow != null || read.refurbishedLow != null ? 'No new offer on Prisjakt, only used or refurbished ones' : 'No new offer on Prisjakt'
  return 'No price on the page'
}

/**
 * One check. The watch keeps the last price really read: a blocked or failed
 * check updates only its time, status and error — and so does a link on a
 * listed site, which is never fetched (not_allowed). One exception: when
 * Prisjakt's offer list has no new offer, a kept price of another kind (read
 * before 188, or mixed) goes — it may be a used one. `prev_low` is the last
 * DIFFERENT price before the current one (the card's "↓ 500 since …") of the
 * same kind: a price that covers something else than the last one (new offers
 * only now, all offers before 188) starts its own trend. A point is added for
 * every price read — except a repeat within the hour with nothing changed (a
 * second tap on Check now).
 */
async function checkRow(supabase: SupabaseClient, userId: string, item: Item, prev: Watch | null, listed: readonly string[]): Promise<CheckOutcome> {
  let at = new Date().toISOString()
  const url = String(item.url)
  let read: (PriceRead & { finalUrl: string }) | null = null
  let failure: string | null = null
  let refused: string | null = null
  let reused = false
  try {
    const got = await readOnce(userId, url, listed)
    read = got.read
    reused = got.reused
    // A read from the last hour is stored as of when it was made.
    at = new Date(got.at).toISOString()
  } catch (e) {
    if (e instanceof SiteRefused || e instanceof RobotsRefused) refused = e.message
    failure = e instanceof FetchError ? e.message : 'Couldn\'t read the page'
  }

  // The link may have changed while the page was read (that deletes the watch); never save a price for the old one.
  const { data: now } = await supabase.from('shop_items').select('url').eq('id', item.id).eq('user_id', userId).maybeSingle()
  if (!now || now.url !== url) return { id: item.id, status: 'error', low: null, currency: null, error: 'The link changed while it was checked' }

  const same = prev && prev.url === url ? prev : null
  const kept = {
    source: same?.source ?? null, name: same?.name ?? null, image: same?.image ?? null, low: same?.low ?? null, high: same?.high ?? null,
    offers: same?.offers ?? null, currency: same?.currency ?? null, in_stock: same?.in_stock ?? null, was: same?.was ?? null,
    return_days: same?.return_days ?? null, last_ok_at: same?.last_ok_at ?? null, prev_low: same?.prev_low ?? null, prev_at: same?.prev_at ?? null,
    condition: same?.condition ?? null, used_low: same?.used_low ?? null, refurbished_low: same?.refurbished_low ?? null,
    new_offers: same?.new_offers ?? null,
  }
  // What the kept price covers: a price read before 188 says nothing — Prisjakt's then mixed every offer.
  const keptCovers: PriceCondition = kept.condition ?? (kept.source === 'prisjakt' ? 'mixed' : 'unknown')
  let row: Record<string, unknown>
  let outcome: CheckOutcome
  if (read && read.status === 'ok' && read.low != null) {
    const comparable = kept.low != null && keptCovers === read.condition
    const changed = comparable && kept.low !== read.low
    row = {
      source: read.source, name: read.name, image: read.image, low: read.low, high: read.high, offers: read.offers,
      currency: read.currency, in_stock: read.inStock, was: read.was, return_days: read.returnDays, last_ok_at: at,
      prev_low: changed ? kept.low : comparable ? kept.prev_low : null, prev_at: changed ? kept.last_ok_at : comparable ? kept.prev_at : null,
      condition: read.condition, used_low: read.usedLow, refurbished_low: read.refurbishedLow,
      // Prisjakt's new offers, one per shop (price match, migration 191); a shop's own page has none.
      new_offers: read.newOffers,
      status: 'ok', error: null,
    }
    outcome = { id: item.id, status: 'ok', low: read.low, currency: read.currency, ...(reused ? { reused, checkedAt: at } : {}) }
    const repeat = same && same.status === 'ok' && same.last_ok_at && Date.parse(at) - Date.parse(same.last_ok_at) < 3600_000
      && same.low === read.low && same.high === read.high && same.offers === read.offers && same.condition === read.condition
      && same.in_stock === read.inStock
    if (!repeat) {
      // Each point keeps the read's stock (migration 190), so "back in stock" can be read from the history.
      const { error } = await supabase.from('shop_price_points').insert({
        user_id: userId, item_id: item.id, checked_at: at, low: read.low, high: read.high, offers: read.offers, currency: read.currency, source: read.source,
        condition: read.condition, used_low: read.usedLow, refurbished_low: read.refurbishedLow, in_stock: read.inStock,
      })
      if (error) return { ...outcome, status: 'error', error: missingTable(error) ? NOT_MIGRATED : error.message }
    }
  } else {
    const status = refused ? 'not_allowed' : read ? read.status : 'error'
    const error = refused ?? (read ? noPriceReason(read) : failure)
    // Prisjakt's offer list was read and has no new offer. A kept price of another kind — read before 188, or
    // Prisjakt's mixed figures — may be a used or refurbished one: it goes, with its trend and its day, so the card
    // never shows it as the price now. A kept new price stays as the last new price read.
    const listRead = read?.condition === 'new'
    const otherKind = listRead && keptCovers !== 'new'
    // A page that answered without a price still tells its name and picture (and Prisjakt its used and refurbished offers).
    row = {
      ...kept, name: read?.name ?? kept.name, image: read?.image ?? kept.image, status, error,
      ...(listRead && read ? { condition: 'new', used_low: read.usedLow, refurbished_low: read.refurbishedLow, new_offers: read.newOffers } : {}),
      ...(otherKind ? { low: null, high: null, offers: null, was: null, prev_low: null, prev_at: null, last_ok_at: null } : {}),
    }
    outcome = { id: item.id, status, low: null, currency: null, error: error ?? undefined, ...(reused ? { reused, checkedAt: at } : {}) }
  }
  const { error } = await supabase.from('shop_price_watch').upsert({ item_id: item.id, user_id: userId, url, checked_at: at, ...row }, { onConflict: 'item_id' })
  if (error) return { ...outcome, status: 'error', error: missingTable(error) ? NOT_MIGRATED : error.message }
  return outcome
}

async function watchesFor(supabase: SupabaseClient, ids: string[]): Promise<Map<string, Watch>> {
  const out = new Map<string, Watch>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('shop_price_watch').select(WATCH_COLUMNS).in('item_id', ids.slice(i, i + 200))
    if (error) throw error
    for (const w of (data ?? []) as Watch[]) out.set(w.item_id, w)
  }
  return out
}

const osloDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

const PAGE = 1000

/**
 * The links due a check: things to buy (a model while its general wish is
 * open) and things you own that can still go back. The database filters them
 * and they are read page by page, so rows that are not due (things kept past
 * their return day, gone, general wishes) can never push a due one out.
 */
async function dueItems(supabase: SupabaseClient, userId: string): Promise<Item[]> {
  const today = osloDay(new Date().toISOString())
  type R = Item & { status: string; option_for: string | null }
  const rows: R[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('shop_items')
      .select('id, url, status, option_for')
      .eq('user_id', userId)
      .eq('list', 'wishlist')
      .eq('kind', 'item')
      .not('url', 'is', null)
      .or(`status.eq.wishlist,and(status.eq.bought,disposal.is.null,return_by.gte.${today})`)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...((data ?? []) as R[]))
    if (!data || data.length < PAGE) break
  }
  // A model to buy is due while its general wish is still to buy (a bought model goes on by its return day).
  const wishIds = [...new Set(rows.filter(r => r.status === 'wishlist' && r.option_for).map(r => r.option_for as string))]
  const openWish = new Set<string>()
  for (let i = 0; i < wishIds.length; i += 200) {
    const { data, error } = await supabase.from('shop_items').select('id')
      .eq('user_id', userId).eq('status', 'wishlist').in('id', wishIds.slice(i, i + 200))
    if (error) throw error
    for (const w of (data ?? []) as { id: string }[]) openWish.add(w.id)
  }
  return rows.filter(r => /^https?:\/\//i.test(String(r.url)) && (r.status !== 'wishlist' || !r.option_for || openWish.has(r.option_for)))
}

interface RatesResult { needed: number; filled: number; pending: number; error?: string }

/**
 * Asks Norges Bank for the (currency, day) pairs not cached yet — one request
 * for their span, a week before it so a weekend or a holiday at the start has
 * a business day to carry — and caches the ones it publishes in fx_rates_nok.
 * A day it has not published (today before 16:00, the future) stays missing.
 */
async function cacheRates(supabase: SupabaseClient, missing: readonly { c: string; d: string }[], today: string): Promise<{ rows: CalendarRate[]; error?: string }> {
  const start = new Date(Date.parse(`${missing.map(p => p.d).sort()[0]}T00:00:00Z`) - 7 * 86400_000).toISOString().slice(0, 10)
  const end = missing.map(p => p.d).sort().pop() as string
  const currencies = [...new Set(missing.map(p => p.c))]
  // The limit covers the body too: an answer that stops halfway must end as well.
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 10_000)
  try {
    const res = await fetch(norgesBankUrl(start, end > today ? today : end, currencies), { signal: ctl.signal, headers: { Accept: 'application/vnd.sdmx.data+json, application/json' } })
    if (!res.ok) throw new Error(`Norges Bank answered ${res.status}`)
    const calendar = calendarRates(parseNorgesBank(await res.json()), start, end > today ? today : end)
    const wanted = new Set(missing.map(p => `${p.c}|${p.d}`))
    const rows = calendar.filter(r => wanted.has(`${r.currency}|${r.day}`))
    for (let i = 0; i < rows.length; i += 500) {
      const { error: upErr } = await supabase.from('fx_rates_nok').upsert(rows.slice(i, i + 500), { onConflict: 'day,currency' })
      if (upErr) throw upErr
    }
    return { rows }
  } catch (e) {
    return { rows: [], error: ctl.signal.aborted ? 'Norges Bank took too long to answer' : (e as Error).message }
  } finally {
    clearTimeout(timer)
  }
}

const DAY_RATES_LIMIT = 60

/**
 * The NOK rates of given days, for a chain being built in the app (nothing
 * is saved yet, so no row waits for them): the cached ones, and the rest
 * fetched from Norges Bank and cached. Only TRY / EUR / USD, only days from
 * 1990 to today. A day Norges Bank has not published is left out.
 */
async function dayRates(supabase: SupabaseClient, raw: unknown): Promise<{ rates: { currency: string; day: string; nok_per_unit: number }[]; error?: string }> {
  const today = osloDay(new Date().toISOString())
  const seen = new Set<string>()
  const pairs: { c: string; d: string }[] = []
  for (const p of Array.isArray(raw) ? raw : []) {
    const c = typeof p?.currency === 'string' ? p.currency : ''
    const d = typeof p?.day === 'string' ? p.day : ''
    if (!(NB_CURRENCIES as readonly string[]).includes(c) || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '1990-01-01' || d > today || seen.has(`${c}|${d}`)) continue
    seen.add(`${c}|${d}`)
    pairs.push({ c, d })
    if (pairs.length >= DAY_RATES_LIMIT) break
  }
  if (!pairs.length) return { rates: [] }
  const read = async () => {
    const { data, error } = await supabase.from('fx_rates_nok').select('day, currency, nok_per_unit')
      .in('day', [...new Set(pairs.map(p => p.d))]).in('currency', [...new Set(pairs.map(p => p.c))])
    if (error) throw error
    return ((data ?? []) as { day: string; currency: string; nok_per_unit: number }[])
      .filter(r => seen.has(`${r.currency}|${r.day}`))
      .map(r => ({ currency: r.currency, day: r.day, nok_per_unit: Number(r.nok_per_unit) }))
  }
  try {
    const have = await read()
    const got = new Set(have.map(r => `${r.currency}|${r.day}`))
    const missing = pairs.filter(p => !got.has(`${p.c}|${p.d}`))
    if (!missing.length) return { rates: have }
    const cached = await cacheRates(supabase, missing, today)
    const added = cached.rows.map(r => ({ currency: r.currency, day: r.day, nok_per_unit: Number(r.nok_per_unit) }))
    return { rates: [...have, ...added], ...(cached.error ? { error: cached.error } : {}) }
  } catch (e) {
    return { rates: [], error: missingTable(e as { code?: string }) ? NOT_MIGRATED : (e as Error).message }
  }
}

/**
 * Fills the rates the caller's rows wait for: which (currency, day) pairs are
 * missing, Norges Bank's answer for that span (a week before it, so a weekend
 * or a holiday at the start has a business day to carry), cached in
 * fx_rates_nok, then each waiting row is touched with its own rate column set
 * to NULL (it already is) — the trigger looks the rate up again. A rate typed
 * by hand is never in the list (its column is not NULL), so nothing else
 * changes.
 */
async function fillRates(supabase: SupabaseClient, userId: string): Promise<RatesResult> {
  const need = new Map<string, Set<string>>() // currency → days
  const want = (currency: string | null, day: string | null) => {
    if (!currency || currency === 'NOK' || !day) return
    need.set(currency, (need.get(currency) ?? new Set()).add(day))
  }
  const bought = await supabase.from('shop_items').select('id, currency, bought_at').eq('user_id', userId)
    .eq('status', 'bought').not('price', 'is', null).neq('currency', 'NOK').is('fx_nok', null).limit(1000)
  if (bought.error) return { needed: 0, filled: 0, pending: 0, error: missingTable(bought.error) || /fx_nok/.test(bought.error.message ?? '') ? NOT_MIGRATED : bought.error.message }
  const sold = await supabase.from('shop_items').select('id, sale_currency, disposed_on').eq('user_id', userId)
    .not('sale_price', 'is', null).neq('sale_currency', 'NOK').is('sale_fx_nok', null).limit(1000)
  const costs = await supabase.from('shop_item_costs').select('id, currency, spent_on').eq('user_id', userId)
    .neq('currency', 'NOK').is('fx_nok', null).limit(1000)
  const readError = sold.error ?? costs.error
  if (readError) return { needed: 0, filled: 0, pending: 0, error: readError.message }
  const boughtRows = (bought.data ?? []) as { id: string; currency: string; bought_at: string | null }[]
  const soldRows = (sold.data ?? []) as { id: string; sale_currency: string; disposed_on: string | null }[]
  const costRows = (costs.data ?? []) as { id: string; currency: string; spent_on: string }[]
  for (const r of boughtRows) want(r.currency, r.bought_at ? osloDay(r.bought_at) : null)
  for (const r of soldRows) want(r.sale_currency, r.disposed_on)
  for (const r of costRows) want(r.currency, r.spent_on)
  const pairs = [...need].flatMap(([c, days]) => [...days].map(d => ({ c, d })))
  if (!pairs.length) return { needed: 0, filled: 0, pending: 0 }

  // Already cached (a day another row filled): only the rows need touching.
  const days = pairs.map(p => p.d).sort()
  const today = osloDay(new Date().toISOString())
  const to = days[days.length - 1] > today ? today : days[days.length - 1]
  const from = days[0]
  const { data: cached } = await supabase.from('fx_rates_nok').select('day, currency').gte('day', from).lte('day', to)
  const have = new Set(((cached ?? []) as { day: string; currency: string }[]).map(r => `${r.currency}|${r.day}`))
  const missing = pairs.filter(p => !have.has(`${p.c}|${p.d}`))

  let error: string | undefined
  if (missing.length) {
    const cached = await cacheRates(supabase, missing, today)
    for (const r of cached.rows) have.add(`${r.currency}|${r.day}`)
    error = cached.error
  }

  // Touch the rows whose rate is now cached.
  const ready = (c: string | null, d: string | null) => !!c && !!d && have.has(`${c}|${d}`)
  const ids = (list: { id: string }[]) => list.map(r => r.id)
  const boughtReady = ids(boughtRows.filter(r => ready(r.currency, r.bought_at ? osloDay(r.bought_at) : null)))
  const soldReady = ids(soldRows.filter(r => ready(r.sale_currency, r.disposed_on)))
  const costReady = ids(costRows.filter(r => ready(r.currency, r.spent_on)))
  let filled = 0
  for (let i = 0; i < boughtReady.length; i += 200) {
    const { data, error: e } = await supabase.from('shop_items').update({ fx_nok: null }).eq('user_id', userId).in('id', boughtReady.slice(i, i + 200)).is('fx_nok', null).select('id, fx_nok')
    if (e) { error = e.message; break }
    filled += ((data ?? []) as { fx_nok: number | null }[]).filter(r => r.fx_nok != null).length
  }
  for (let i = 0; i < soldReady.length; i += 200) {
    const { data, error: e } = await supabase.from('shop_items').update({ sale_fx_nok: null }).eq('user_id', userId).in('id', soldReady.slice(i, i + 200)).is('sale_fx_nok', null).select('id, sale_fx_nok')
    if (e) { error = e.message; break }
    filled += ((data ?? []) as { sale_fx_nok: number | null }[]).filter(r => r.sale_fx_nok != null).length
  }
  for (let i = 0; i < costReady.length; i += 200) {
    const { data, error: e } = await supabase.from('shop_item_costs').update({ fx_nok: null }).eq('user_id', userId).in('id', costReady.slice(i, i + 200)).is('fx_nok', null).select('id, fx_nok')
    if (e) { error = e.message; break }
    filled += ((data ?? []) as { fx_nok: number | null }[]).filter(r => r.fx_nok != null).length
  }
  const total = boughtRows.length + soldRows.length + costRows.length
  return { needed: total, filled, pending: total - filled, ...(error ? { error } : {}) }
}

// Constant-time secret check (security review 26.10.2026): both sides are
// hashed to the same length first, so the answer time shows neither the
// secret's length nor how much of it matched. Never log either value.
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [a, b] = await Promise.all([hash(given), hash(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/** A host name for the picture memory: made here from a parsed https address (never a path or a query), lower case, no `www.`; null when it is no public host name. */
function pictureHost(url: string): string | null {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/\.+$/, '').replace(/^www\./, '')
    if (u.protocol !== 'https:' || host.length > 253 || /^\d+(\.\d+){3}$/.test(host)) return null
    return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host) ? host : null
  } catch { return null }
}

const PICTURE_JOB = 'shop_picture'
/** At most this many hosts are remembered per owner (cleared ones included): past it the oldest by `updated_at` make room, so a hostile page cannot grow the table by naming hosts and learning never stops. */
const PICTURE_HOSTS_MAX = 200

/**
 * How a picture read went on a host (the app asks `for: 'picture'`, a product page the AI's own search returned): one count in
 * `ai_source_stats` through `ai_source_note` (service role only; migration 203). Only the app's ranking reads it, and it ORDERS
 * candidates: it never makes an address. `url` is the host to credit: the page's own, after its redirects. Best effort: a failure
 * here never changes the read's answer.
 */
async function notePictureHost(supabase: SupabaseClient, userId: string, url: string, ok: boolean, reason: string): Promise<void> {
  try {
    const host = pictureHost(url)
    if (!host) return
    const { data: rows } = await supabase.from('ai_source_stats').select('id, host').eq('user_id', userId).eq('job', PICTURE_JOB).order('updated_at', { ascending: true }).limit(PICTURE_HOSTS_MAX + 50)
    const have = rows ?? []
    if (have.length >= PICTURE_HOSTS_MAX && !have.some(r => r.host === host)) {
      const drop = have.slice(0, have.length - PICTURE_HOSTS_MAX + 1).map(r => r.id)
      await supabase.from('ai_source_stats').delete().eq('user_id', userId).eq('job', PICTURE_JOB).in('id', drop)
    }
    await supabase.rpc('ai_source_note', { p_user: userId, p_job: PICTURE_JOB, p_host: host, p_ok: ok, p_reason: reason })
  } catch { /* the memory is a convenience */ }
}

/** A picture address only when it is https on a public host (the page's own data is input: a private or local address is never given on). */
function publicPicture(image: string | null): string | null {
  if (!image) return null
  try {
    const u = new URL(image)
    return u.protocol === 'https:' && !u.username && !u.password && !isPrivateHost(u.hostname) ? image : null
  } catch { return null }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const started = Date.now()
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())

  let body: { action?: string; url?: unknown; ids?: unknown; pairs?: unknown; for?: unknown } = {}
  try { body = await req.json() } catch { /* empty */ }

  let userId: string
  const sentSecret = req.headers.get('x-cron-secret')
  if (sentSecret) {
    const secret = Deno.env.get('SHOP_PRICE_CRON_SECRET')
    if (!secret || !(await sameSecret(sentSecret, secret))) return json({ error: 'Invalid cron secret' }, 401)
    const owner = Deno.env.get('HEVY_USER_ID')
    if (!owner) return json({ error: 'HEVY_USER_ID is not set' }, 500)
    userId = owner
    body.action = 'sweep'
  } else {
    const auth = req.headers.get('authorization')
    if (!auth) return json({ error: 'Missing authorization header' }, 401)
    const { data: { user }, error } = await supabase.auth.getUser(auth.replace('Bearer ', ''))
    if (error || !user) return json({ error: 'Invalid token' }, 401)
    if (!(await isAppUser(user.id))) return json({ error: 'forbidden' }, 403)
    userId = user.id
    if (body.action === 'sweep') return json({ error: 'The sweep runs from the cron only' }, 403)
  }

  if (body.action === 'read') {
    const url = typeof body.url === 'string' ? body.url.trim() : ''
    if (!url) return json({ error: 'url required' }, 400)
    try {
      const got = await readOnce(userId, url, await listedSites(supabase))
      // A picture read (a product page the AI named): only a public https picture leaves, and the host AFTER redirects is credited
      // (a repeat from the last hour is not counted again).
      const asked = body.for === 'picture'
      const image = asked ? publicPicture(got.read.image) : got.read.image
      if (asked && !got.reused) await notePictureHost(supabase, userId, got.read.finalUrl ?? url, !!image, image ? 'ok' : got.read.status === 'blocked' ? 'blocked' : got.read.status === 'ok' || got.read.status === 'no_price' ? 'no_picture' : 'error')
      return json({ result: {
        ...got.read, ...(asked ? { image } : {}), at: new Date(got.at).toISOString(), ...(got.reused ? { reused: true } : {}),
        ...(got.read.status !== 'ok' ? { reason: noPriceReason(got.read) } : {}),
      } })
    } catch (e) {
      if (e instanceof SiteRefused || e instanceof RobotsRefused) {
        if (body.for === 'picture') await notePictureHost(supabase, userId, url, false, 'not_allowed')
        return json({ result: { ...notAllowedRead(url), site: e.site, refusal: e.refusal, reason: e.message, at: new Date().toISOString(), finalUrl: url } })
      }
      // An unreachable site is remembered too (a picture read only).
      if (body.for === 'picture') await notePictureHost(supabase, userId, url, false, 'error')
      return json({ error: e instanceof FetchError ? e.message : 'Couldn\'t read the page', code: e instanceof FetchError ? e.code : 'upstream' }, 200)
    }
  }

  if (body.action === 'rates') return json({ rates: await fillRates(supabase, userId) })

  if (body.action === 'day_rates') return json(await dayRates(supabase, body.pairs))

  if (body.action === 'check') {
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((x): x is string => typeof x === 'string').slice(0, USER_LIMIT)
    if (!ids.length) return json({ error: 'ids required' }, 400)
    const { data, error } = await supabase.from('shop_items').select('id, url').eq('user_id', userId).in('id', ids)
    if (error) return json({ error: error.message }, 200)
    let watches: Map<string, Watch>
    let listed: string[]
    try {
      listed = await listedSites(supabase)
      watches = await watchesFor(supabase, ids)
    } catch (e) { return json({ error: missingTable(e as { code?: string }) ? NOT_MIGRATED : (e as Error).message }, 200) }
    const results: CheckOutcome[] = []
    for (const item of (data ?? []) as Item[]) {
      if (!item.url || !/^https?:\/\//i.test(item.url)) { results.push({ id: item.id, status: 'error', low: null, currency: null, error: 'No link to check' }); continue }
      // Checked under an hour ago (the same link): that check is the answer — no new read. A refusal is answered
      // again as itself (it reads nothing either way), never as "already checked"; a failed check (error) read
      // nothing, so Check now may try again at once.
      const w = watches.get(item.id)
      if (w && w.url === item.url && w.status !== 'not_allowed' && w.status !== 'error' && Date.now() - Date.parse(w.checked_at) < REUSE_MS) {
        results.push({ id: item.id, status: w.status as CheckOutcome['status'], low: w.low, currency: w.currency, error: w.error ?? undefined, reused: true, checkedAt: w.checked_at })
        continue
      }
      results.push(await checkRow(supabase, userId, item, w ?? null, listed))
    }
    return json({ results })
  }

  if (body.action === 'sweep') {
    const rates = await fillRates(supabase, userId)
    let items: Item[]
    let watches: Map<string, Watch>
    let listed: string[]
    try {
      listed = await listedSites(supabase)
      items = await dueItems(supabase, userId)
      watches = await watchesFor(supabase, items.map(i => i.id))
    } catch (e) {
      return json({ rates, error: missingTable(e as { code?: string }) ? NOT_MIGRATED : (e as Error).message }, 500)
    }
    const due = Date.now() - DUE_HOURS * 3600_000
    // A refusal answers the same every morning: the same link isn't asked again. A bot check may be lifted, so it
    // is asked again on the 7th Oslo day after its last check (the screens say which day). Check now still tries.
    const retryBefore = addDay(osloDay(new Date().toISOString()), -BLOCKED_RETRY_DAYS)
    const settled = (w: Watch | undefined, i: Item) => !!w && w.url === i.url
      && (w.status === 'not_allowed' || (w.status === 'blocked' && osloDay(w.checked_at) > retryBefore))
    const queue = items
      .filter(i => { const w = watches.get(i.id); return !settled(w, i) && (!w || w.url !== i.url || Date.parse(w.checked_at) < due) })
      .sort((a, b) => (watches.get(a.id)?.checked_at ?? '').localeCompare(watches.get(b.id)?.checked_at ?? ''))
      .slice(0, SWEEP_LIMIT)
    const results: CheckOutcome[] = []
    for (const item of queue) {
      if (Date.now() - started > SWEEP_BUDGET_MS) break
      results.push(await checkRow(supabase, userId, item, watches.get(item.id) ?? null, listed))
    }
    // History older than two years goes.
    const cutoff = new Date(Date.now() - POINTS_KEEP_DAYS * 86400_000).toISOString()
    await supabase.from('shop_price_points').delete().eq('user_id', userId).lt('checked_at', cutoff)
    return json({ rates, checked: results.length, left: queue.length - results.length, results })
  }

  return json({ error: 'Unknown action' }, 400)
})
