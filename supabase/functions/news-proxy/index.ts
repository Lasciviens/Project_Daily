// POST /  → fetch RSS feed by URL, return raw XML
// GET  /?url=<imgUrl> → proxy an image from a trusted feed CDN
//
// The one function with no caller check (a feed fetch and an <img> send no
// JWT), so the allow-lists are its only guard. Redirects are never followed
// blindly: every hop is checked against the same list as the first URL (at
// most MAX_REDIRECTS), an image answer must be image/*, and both answers have
// a size cap — otherwise an open redirect on a listed site would make this an
// open proxy (security review 26.10.2026; scripts/verify-ssrf-guard.cjs).

// <service-call>
// GENERATED from src/shared/net/serviceCall.ts by scripts/sync-service-call.mjs.
// Do not edit here — edit the source and re-run the script.
/* eslint-disable @typescript-eslint/no-unused-vars -- a function uses only part of this module (linted in src/) */

// One call to an outside service from an edge function, with a limit (24.12.2026). The one source: this file is copied
// into each function between the `// <service-call>` markers by scripts/sync-service-call.mjs (a function carries no
// shared import), so edit it here. The browser has its own, much smaller one: fetchWithin.ts.
//
// - The limit covers the whole answer, its body too, and a second try: a service that takes the call and then says
//   nothing can't hold the function until the platform stops it at 150 s.
// - Only a call that may be repeated is tried again, once, after a short pause (`again`).
// - An error names the service in plain words, never an address, a key or the service's own text.

/** Why a call failed, for the code that must tell "sign in again" from "it is down". */
type ServiceFailureKind =
  | 'busy'          // 429: too many requests
  | 'down'          // 5xx
  | 'slow'          // no whole answer inside the limit
  | 'unreachable'   // the network failed
  | 'refused'       // 401 / 403
  | 'rejected'      // another status that is not a success
  | 'unreadable'    // an answer this app can't read

class ServiceError extends Error {
  readonly service: string
  readonly kind: ServiceFailureKind
  /** The HTTP status, 0 when there was no answer. */
  readonly status: number
  /** The service may have done what was asked, although no good answer came. A write is then never sent again blindly. */
  readonly maybeDone: boolean
  constructor(service: string, kind: ServiceFailureKind, message: string, status = 0, maybeDone = false) {
    super(message)
    this.name = 'ServiceError'
    this.service = service
    this.kind = kind
    this.status = status
    this.maybeDone = maybeDone
  }
}

/** Down, busy, slow or unreadable: it passes by itself, and says nothing about the sign-in. */
const isPassing = (e: unknown): boolean => e instanceof ServiceError && e.kind !== 'refused' && e.kind !== 'rejected'

interface ServiceCall {
  /** The name a person reads in an error. */
  service: string
  /** The whole call ends within this, its second try and the pause before it included. */
  limitMs: number
  /** When the run making the call must have ended (ms since 1970): no call lasts past it, and none starts after it. */
  until?: number
  /**
   * What may be tried once more: 'read' — a network failure, a 5xx or a 429; 'busy' — only a 429 (the service did
   * nothing); 'never'. A GET is a 'read', anything else 'never', unless said here.
   */
  again?: 'read' | 'busy' | 'never'
  /** What a 401 or 403 means here: 'sign-in' (the default) or 'API key'. */
  proof?: string
  /** The largest answer read (20 MB). */
  maxBytes?: number
  /** Asked before the body is read: false leaves it unread (a redirect, a file of another type). */
  wantsBody?: (status: number, headers: Headers) => boolean
  /** The fetch to use when it is not the global one. */
  fetch?: typeof fetch
}

interface ServiceAnswer {
  service: string
  status: number
  ok: boolean
  headers: Headers
  bytes: ArrayBuffer
  text: () => string
  /** The body as JSON; an HTML page, an empty or a half body is a failure in plain words. */
  json: () => unknown
}

const SERVICE_PAUSE_MS = 1_500
/** A service that asks for a longer wait than this is not waited for: the caller hears how long it is. */
const SERVICE_WAIT_MAX_MS = 10_000
const SERVICE_MAX_BYTES = 20 * 1024 * 1024

const unreadableAnswer = (service: string, status = 200, maybeDone = true) =>
  new ServiceError(service, 'unreadable', `${service} sent an answer this app could not read — try again in a few minutes`, status, maybeDone)

/** `Retry-After` in ms: a number of seconds or an HTTP date; null when it is absent or neither. */
function retryAfterMs(headers: Headers, now = Date.now()): number | null {
  const raw = headers.get('retry-after')?.trim()
  if (!raw) return null
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - now
  return Number.isFinite(ms) ? Math.max(0, ms) : null
}

function inWords(ms: number | null): string {
  if (ms === null) return 'in a few minutes'
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  if (minutes > 120) return `in ${Math.ceil(minutes / 60)} hours`
  return `in ${minutes} minute${minutes === 1 ? '' : 's'}`
}

/** A status that is not a success, in plain words. */
function serviceFailure(answer: Pick<ServiceAnswer, 'service' | 'status' | 'headers'>, proof = 'sign-in'): ServiceError {
  const { service, status, headers } = answer
  if (status === 429) return new ServiceError(service, 'busy', `${service} is busy (too many requests) — try again ${inWords(retryAfterMs(headers))}`, status)
  if (status >= 500) return new ServiceError(service, 'down', `${service} has a problem on its side (HTTP ${status}) — try again in a few minutes`, status, true)
  if (status === 401 || status === 403) return new ServiceError(service, 'refused', `${service} refused the ${proof} (HTTP ${status})`, status)
  return new ServiceError(service, 'rejected', `${service} did not accept the request (HTTP ${status})`, status)
}

async function readWithin(res: Response, call: ServiceCall): Promise<ArrayBuffer> {
  const max = call.maxBytes ?? SERVICE_MAX_BYTES
  const tooLarge = () => new ServiceError(call.service, 'unreadable', `${call.service} sent more than this app reads`, res.status, true)
  if (!res.body) return new ArrayBuffer(0)
  if (call.wantsBody && !call.wantsBody(res.status, res.headers)) { await res.body.cancel(); return new ArrayBuffer(0) }
  if (Number(res.headers.get('content-length')) > max) { await res.body.cancel(); throw tooLarge() }
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) { await reader.cancel(); throw tooLarge() }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out.buffer
}

async function askOnce(url: string, init: RequestInit, call: ServiceCall, end: number): Promise<ServiceAnswer> {
  const { service } = call
  const left = end - Date.now()
  if (left <= 0) throw new ServiceError(service, 'slow', `There was no time left to ask ${service} — try again in a few minutes`)
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ServiceError(service, 'slow', `${service} took too long to answer — try again in a few minutes`, 0, true))
      abort.abort()
    }, left)
  })
  const ask = async (): Promise<ServiceAnswer> => {
    const res = await (call.fetch ?? fetch)(url, { ...init, signal: abort.signal })
    const bytes = await readWithin(res, call)
    const text = () => new TextDecoder().decode(bytes)
    const json = () => { try { return JSON.parse(text()) as unknown } catch { throw unreadableAnswer(service, res.status) } }
    return { service, status: res.status, ok: res.ok, headers: res.headers, bytes, text, json }
  }
  try {
    return await Promise.race([ask(), late])
  } catch (e) {
    if (e instanceof ServiceError) throw e
    // The network's own error quotes the address, and some addresses hold a key: only the service is named.
    throw new ServiceError(service, 'unreachable', `${service} could not be reached — try again in a few minutes`, 0, true)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * One call. Answers whatever status the service gave; throws a ServiceError only when there is no whole answer. The
 * second try, when there is one, starts inside the same limit.
 */
async function callService(url: string, init: RequestInit, call: ServiceCall): Promise<ServiceAnswer> {
  const end = Math.min(Date.now() + call.limitMs, call.until ?? Infinity)
  const again = call.again ?? ((init.method ?? 'GET').toUpperCase() === 'GET' ? 'read' : 'never')
  for (let last = again === 'never'; ; last = true) {
    let answer: ServiceAnswer | null = null
    let failure: unknown = null
    try { answer = await askOnce(url, init, call, end) } catch (e) { failure = e }
    const status = answer?.status ?? 0
    const mayRepeat = answer
      ? status === 429 || (status >= 500 && again === 'read')
      : again === 'read' && failure instanceof ServiceError && failure.kind === 'unreachable'
    const wait = (status === 429 && answer ? retryAfterMs(answer.headers) : null) ?? SERVICE_PAUSE_MS
    // At least a second must be left for the second try.
    if (last || !mayRepeat || wait > SERVICE_WAIT_MAX_MS || Date.now() + wait + 1_000 > end) {
      if (answer) return answer
      throw failure
    }
    await new Promise(resolve => { setTimeout(resolve, wait) })
  }
}

/** One call whose success is a JSON body: any other status, and a body that isn't JSON, throws a ServiceError. */
async function callForJson(url: string, init: RequestInit, call: ServiceCall): Promise<unknown> {
  const answer = await callService(url, init, call)
  if (!answer.ok) throw serviceFailure(answer, call.proof)
  return answer.json()
}

/**
 * A database write that must land, tried four times over about 3 s: a renewed sign-in whose old refresh token is dead
 * already can't be asked for twice, so the save is repeated, never the renewal. Answers the last error, or null.
 */
async function saveFirmly(write: () => PromiseLike<{ error: unknown }>): Promise<unknown> {
  let problem: unknown = null
  for (const wait of [0, 300, 900, 2_000]) {
    if (wait) await new Promise(resolve => { setTimeout(resolve, wait) })
    try { problem = (await write()).error ?? null } catch (e) { problem = e ?? new Error('no answer') }
    if (problem === null) return null
  }
  return problem
}

/** Refresh tokens this running copy of the function already looked for in full: their refusal is real. */
const refusedForGood = new Set<string>()

/**
 * After a refused renewal: two requests can renew one sign-in at the same moment, and the service then takes the first
 * and refuses the second, whose refresh token died with the first. Reads the stored sign-in until it is no longer the
 * `refused` one, for about 33 s: the other request's renewal may take its whole 30 s and must still be saved. null when
 * nobody renewed it, so the refusal is real — and the next request on this copy, refused with the same token, looks once.
 */
async function renewedMeanwhile<T>(refused: string, read: () => Promise<T | null>, isRenewed: (stored: T) => boolean): Promise<T | null> {
  for (const wait of refusedForGood.has(refused) ? [0] : [0, 1_500, 1_500, 3_000, 6_000, 10_000, 11_000]) {
    if (wait) await new Promise(resolve => { setTimeout(resolve, wait) })
    const stored = await read()
    if (stored !== null && isRenewed(stored)) return stored
  }
  refusedForGood.add(refused)
  return null
}

/* eslint-enable @typescript-eslint/no-unused-vars */
// </service-call>

function imageAllowed(host: string): boolean {
  return ALLOWED_IMAGE_DOMAINS.some(d => host === d || host.endsWith(`.${d}`))
}

const ALLOWED_ORIGINS = ['https://lasciviens.github.io', 'http://localhost:5173']

const ALLOWED_FEED_DOMAINS = [
  'www.vg.no',
  'www.cnnturk.com',
  'feeds.bbci.co.uk',
  'www.tek.no',              // https://www.tek.no/api/rss/rss2/medium/collections
  'feeds.arstechnica.com',   // https://feeds.arstechnica.com/arstechnica/index
]

// A listed domain also covers its subdomains (imageAllowed): VG serves from
// akamai.vgc.no, CNN Türk from image.cnnturk.com — exact matching refused both.
const ALLOWED_IMAGE_DOMAINS = [
  'ichef.bbci.co.uk',
  'vg.no',
  'vgc.no',                         // VG's image CDN (akamai.vgc.no)
  'schibsted.media',                // VG video stills (images.stream.schibsted.media)
  'cnnturk.com',
  'bilder.tv2.no',
  'dbstatic.no',
  'images.tv2.no',
  'cdn.cnnturk.com',
  'c.bilder.no',
  'shared.cdn.smp.schibsted.com',   // tek.no enclosures
  'cdn.arstechnica.net',
]

const UA = 'lascis-board/1.0 (github.com/Lasciviens/Project_Daily)'
const MAX_REDIRECTS = 3
// Measured 26.10.2026: the five feeds are 14–79 KB, their pictures at most 0.3 MB.
const FEED_MAX_BYTES = 2 * 1024 * 1024
const IMAGE_MAX_BYTES = 5 * 1024 * 1024

interface UrlRules { allowed: (host: string) => boolean; protocols: string[] }
const IMAGE_RULES: UrlRules = { allowed: imageAllowed, protocols: ['https:'] }
const FEED_RULES: UrlRules = { allowed: host => ALLOWED_FEED_DOMAINS.includes(host), protocols: ['https:', 'http:'] }

class ProxyError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** `raw` (relative to `base` for a redirect's Location) when it passes the rules. */
function checkUrl(raw: string, base: URL | undefined, rules: UrlRules): URL {
  let url: URL
  try { url = new URL(raw, base) } catch { throw new ProxyError(base ? 502 : 400, base ? 'Invalid redirect' : 'Invalid url') }
  if (!rules.protocols.includes(url.protocol)) throw new ProxyError(base ? 403 : 400, rules.protocols.length === 1 ? 'HTTPS only' : 'HTTP or HTTPS only')
  if (url.username || url.password || !rules.allowed(url.hostname)) {
    throw new ProxyError(403, base ? 'Redirect to a domain that is not allowed' : 'Domain not allowed')
  }
  return url
}

// One picture or feed, all its redirects included, gets this long: a page of cards asks for many at once, and a source
// that never answers must not hold each of them until the platform's 150 s.
const PROXY_MS = 15_000

/** Fetches an allowed URL, following at most MAX_REDIRECTS redirects, each re-checked. A body is read only when the
 *  answer is a success of a wanted type, and never more of it than `maxBytes`. */
async function fetchAllowed(raw: string, rules: UrlRules, headers: Record<string, string>, maxBytes: number, wanted: (type: string) => boolean): Promise<ServiceAnswer> {
  const until = Date.now() + PROXY_MS
  let url = checkUrl(raw, undefined, rules)
  for (let hop = 0; ; hop++) {
    const res = await callService(url.toString(), { headers, redirect: 'manual' }, {
      service: 'The source', limitMs: PROXY_MS, until, maxBytes,
      wantsBody: (status, h) => status >= 200 && status < 300 && wanted(contentType(h)),
    })
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!location) return res
    if (hop >= MAX_REDIRECTS) throw new ProxyError(502, 'Too many redirects')
    url = checkUrl(location, url, rules)
  }
}

const contentType = (h: Headers) => (h.get('content-type') ?? '').trim()
const isImage = (type: string) => /^image\//i.test(type)

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin':  allowed,
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin')
  const fail = (status: number, error: string) => new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' },
  })

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(origin) })
  }

  // ── GET: image proxy ──────────────────────────────────────────────────────
  if (req.method === 'GET') {
    const imageUrl = new URL(req.url).searchParams.get('url')
    if (!imageUrl) return fail(400, 'Missing url')

    try {
      const upstream = await fetchAllowed(imageUrl, IMAGE_RULES, {
        'User-Agent': UA,
        'Accept':     'image/*,image/webp,*/*;q=0.8',
        // Send no Referer so CDN hotlink checks pass
      }, IMAGE_MAX_BYTES, isImage)
      if (!upstream.ok) return fail(502, serviceFailure(upstream).message)
      const type = contentType(upstream.headers)
      if (!isImage(type)) return fail(415, 'Not an image')

      return new Response(upstream.bytes, {
        headers: {
          ...corsHeaders(origin),
          'Content-Type':  type,
          'Cache-Control': 'public, max-age=86400',
          // An image opened on its own (an SVG, say) runs no script here.
          'X-Content-Type-Options':  'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        },
      })
    } catch (err) {
      if (err instanceof ProxyError) return fail(err.status, err.message)
      return fail(502, err instanceof ServiceError ? err.message : 'Upstream unreachable')
    }
  }

  // ── POST: RSS feed proxy ──────────────────────────────────────────────────
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders(origin) })
  }

  try {
    const { url } = await req.json() as { url?: string }
    if (!url) return fail(400, 'Missing url')

    const upstream = await fetchAllowed(url, FEED_RULES, { 'User-Agent': UA }, FEED_MAX_BYTES, () => true)
    if (!upstream.ok) return fail(502, serviceFailure(upstream).message)
    // An error page with status 200 would show as "no news": a feed has a feed's root element.
    const xml = upstream.text()
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) return fail(502, 'The source sent a page that is not a feed')

    return new Response(xml, {
      headers: {
        ...corsHeaders(origin),
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    })
  } catch (err) {
    if (err instanceof ProxyError) return fail(err.status, err.message)
    if (err instanceof ServiceError) return fail(502, err.message)
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return fail(500, msg)
  }
})
