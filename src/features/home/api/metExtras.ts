// MET Norway's three smaller products for where the phone is — the radar nowcast (rain soon), the weather warnings
// and the air quality forecast — read with each product's own wait. This file loads on demand, after Home has drawn
// (useWeatherExtras.ts); the forecast itself is weatherApi.ts. Requests, fields and traps: docs/integrations/met.md.

import { weatherCoord } from './weatherApi'
import { logMetRetiring, metRetiring, noteMetRetiring, type MetLog, type MetProduct } from './metNotice'
import { parseNowcast, rainSoonLine, type Nowcast, type RainSoon } from './rainSoon'
import { alertsToShow, parseAlerts, type WeatherAlert } from './weatherAlerts'
import { airNow, parseAirQuality, type AirHour, type AirQuality } from './airQuality'

const MIN = 60_000
const HOUR = 60 * MIN

const NOWCAST = 'https://api.met.no/weatherapi/nowcast/2.0/complete'
const ALERTS = 'https://api.met.no/weatherapi/metalerts/2.0/current.json'
const AIR = 'https://api.met.no/weatherapi/airqualityforecast/0.1/'

/**
 * The shortest time before the same position asks a product again. MET's terms (revised 05.11.2026): "Never repeat
 * requests until the time indicated in the Expires response header" — seen 3 minutes on a nowcast, under 2 on the
 * warnings, 6 on the air forecast — and for warnings "don't make more than one poll every 10 mins". Nowcast is made
 * every 5 minutes; the air forecast is hourly points from one run a day. The wait is the longer of this and the
 * answer's own `Expires`.
 */
export const MET_WAIT_MS = { nowcast: 5 * MIN, alerts: 10 * MIN, air: HOUR } as const
/** A position a product does not cover (the air forecast outside Norway) is not asked again for a day. */
export const NOT_COVERED_WAIT_MS = 24 * HOUR
/** MET refused or throttled (403, 429): "limit traffic immediately" — nothing more for an hour. */
export const REFUSED_WAIT_MS = HOUR
/** An `Expires` further ahead than this is not believed. */
const MAX_WAIT_MS = 6 * HOUR
/** A request that takes longer is given up (the warnings' JSON is slow to make, MET says). */
const TIMEOUT_MS = 10_000
/** An answer longer than this is not read (a warning's polygons can be long; the air forecast is 10 kB). */
const MAX_ANSWER_CHARS = 2_000_000
/** How many positions' last answers a product remembers (a phone on the move asks for a new one about every 100 m). */
const REMEMBERED_POSITIONS = 20

/** One request's outcome: the parsed answer (null: nothing usable) and how long the position waits. */
export interface MetAnswer<T> {
  value: T | null
  /** The answer's `Expires`, ms since 1970. */
  expires?: number | null
  /** Wait at least this long whatever `Expires` says (not covered, refused). */
  hold?: number
  /** MET answered 203: this version of the product is being retired. The answer is still good. */
  retiring?: boolean
}

export interface MetReader<T> {
  (lat: number, lon: number): Promise<T | null>
  /** Sign-out: drops every stored answer and every read under way. */
  forget(): void
}

/**
 * A read of one product that never repeats a position's request sooner than allowed: inside the wait it gives the
 * last answer back and asks nothing — the `weatherReader` pattern (weatherApi.ts), with three differences. The wait
 * is the longer of `minWaitMs` and the answer's `Expires`; "nothing usable" is an answer too, so a product that fails
 * or does not cover the position is left alone for its wait instead of being asked on every tick; and a read never
 * throws. The answers live in memory only, by position. `ask` and `now` are arguments so
 * scripts/verify-weather-extras.cjs can run it.
 */
export function metReader<T>(ask: (lat: number, lon: number) => Promise<MetAnswer<T>>, minWaitMs: number, now: () => number = Date.now): MetReader<T> {
  const last = new Map<string, { until: number; value: T | null }>()
  const underway = new Map<string, Promise<T | null>>()
  // Counts the forgets: a read that began before one does not store its answer after it.
  let forgets = 0
  const read = (lat: number, lon: number): Promise<T | null> => {
    const key = `${lat},${lon}`
    const held = last.get(key)
    if (held && now() < held.until) return Promise.resolve(held.value)
    const running = underway.get(key)
    if (running) return running
    const askedAt = now()
    const began = forgets
    const request: Promise<T | null> = ask(lat, lon)
      .catch((): MetAnswer<T> => ({ value: null }))
      .then(answer => {
        if (began !== forgets) return answer.value
        const byExpires = typeof answer.expires === 'number' && Number.isFinite(answer.expires) ? Math.min(answer.expires - askedAt, MAX_WAIT_MS) : 0
        last.delete(key)
        last.set(key, { until: askedAt + Math.max(minWaitMs, byExpires, answer.hold ?? 0), value: answer.value })
        if (last.size > REMEMBERED_POSITIONS) last.delete(last.keys().next().value as string)
        return answer.value
      })
      .finally(() => { if (underway.get(key) === request) underway.delete(key) })
    underway.set(key, request)
    return request
  }
  return Object.assign(read, { forget: () => { forgets++; last.clear(); underway.clear() } })
}

/**
 * One GET to MET, as a browser may send it: no header of its own (MET does not answer a preflight; the browser adds
 * `Origin`, which is how a web page identifies itself there), the position rounded to 3 decimals (MET allows 4), and
 * the URL built here from constants and two numbers — never from an answer. Nothing is logged: the URL says where the
 * phone is. `fetchImpl` is an argument for the verify script.
 */
export async function askMet<T>(base: string, query: string, lat: number, lon: number, parse: (json: unknown) => T | null, fetchImpl: typeof fetch = fetch): Promise<MetAnswer<T>> {
  let res: Response
  try {
    res = await fetchImpl(`${base}?lat=${weatherCoord(lat)}&lon=${weatherCoord(lon)}${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    // Offline, timed out, or an error answer without CORS headers (Nowcast's 422 outside the Nordic area).
    return { value: null }
  }
  const header = res.headers.get('Expires')
  const expires = header ? Date.parse(header) : NaN
  const timing = { expires: Number.isFinite(expires) ? expires : null }
  if (res.status === 400 || res.status === 404 || res.status === 422) return { ...timing, value: null, hold: NOT_COVERED_WAIT_MS }
  if (res.status === 403 || res.status === 429) return { ...timing, value: null, hold: REFUSED_WAIT_MS }
  if (res.status !== 200 && res.status !== 203) return { ...timing, value: null }
  // 203: MET's notice that this version of the product is being retired — its terms: "this should be logged and/or
  // shown as a warning". The answer is still good; `known` below makes the notice known.
  const retiring = res.status === 203
  try {
    const text = await res.text()
    return { ...timing, retiring, value: text.length > MAX_ANSWER_CHARS ? null : parse(JSON.parse(text)) }
  } catch {
    return { ...timing, retiring, value: null }
  }
}

/** Remembers a product's 203 (metNotice.ts) and passes the answer on; `readWeatherExtras` makes it known. */
const known = (product: MetProduct) => <T>(answer: MetAnswer<T>): MetAnswer<T> => {
  if (answer.retiring) noteMetRetiring(product)
  return answer
}

const readNowcast = metReader<Nowcast>((lat, lon) => askMet(NOWCAST, '', lat, lon, parseNowcast).then(known('nowcast/2.0')), MET_WAIT_MS.nowcast)
const readAlerts = metReader<WeatherAlert[]>((lat, lon) => askMet(ALERTS, '&lang=en', lat, lon, parseAlerts).then(known('metalerts/2.0')), MET_WAIT_MS.alerts)
const readAir = metReader<AirHour[]>((lat, lon) => askMet(AIR, '&areaclass=grunnkrets&filter_vars=AQI', lat, lon, parseAirQuality).then(known('airqualityforecast/0.1')), MET_WAIT_MS.air)

/**
 * Their memory holds where the phone was: signing out empties it with the forecast's (security/accountState.ts →
 * weatherMemory). useWeatherExtras registers this once this file has loaded — not this file itself: it would make
 * the sign-out's small weatherMemory module a file of its own in every page's first download.
 */
export function forgetWeatherExtras(): void {
  readNowcast.forget()
  readAlerts.forget()
  readAir.forget()
}

/** What Home shows beside the forecast. Each part is null when its product gave nothing usable for this position. */
export interface WeatherExtras {
  /** "Rain from 14:20", and until when that holds; null when it is dry. */
  rain: RainSoon | null
  /** The warnings for now and the next day, most severe first; null when the read failed (not the same as none). */
  alerts: WeatherAlert[] | null
  air: AirQuality | null
  /** MET has marked a product version the app reads as retiring (a 203), since the page loaded: the details say so. */
  retiring: boolean
}

/**
 * The three products for one position, each through its own reader — so a call every 5 minutes asks the nowcast, every
 * second one the warnings and the air forecast once an hour (or less often, by each answer's `Expires`). Never throws.
 * `log` is the app's error record: a product that answered 203 gets one line there — its name, never the position —
 * once a product, never once a read (metNotice.ts).
 */
export async function readWeatherExtras(lat: number, lon: number, log?: MetLog): Promise<WeatherExtras> {
  const [nowcast, alerts, air] = await Promise.all([readNowcast(lat, lon), readAlerts(lat, lon), readAir(lat, lon)])
  if (log) logMetRetiring(log)
  const now = Date.now()
  return {
    rain: nowcast ? rainSoonLine(nowcast, now) : null,
    alerts: alerts ? alertsToShow(alerts, now) : null,
    air: air ? airNow(air, now) : null,
    retiring: metRetiring(),
  }
}
