import { fetchWithin, jsonOf } from '../../../shared/net/fetchWithin'

const BASE = 'https://api.met.no/weatherapi/locationforecast/2.0/compact'

/**
 * MET's terms allow at most 4 decimals; 3 (about 100 m) is plenty for a
 * forecast and tells MET (and the service worker's URL cache) less about
 * where you are.
 */
export const weatherCoord = (n: number): number => Math.round(n * 1000) / 1000

/**
 * How long the same position waits before MET is asked again. MET's Locationforecast documentation and its Terms of
 * Service (revised 05.11.2026): "Identical requests should not be repeated more often than every 30 mins for the
 * Nordic region, or every 3rd hour for the rest of the world."
 */
export const WEATHER_WAIT_MS = { nordic: 30 * 60_000, elsewhere: 3 * 60 * 60_000 } as const

/**
 * Whether a position is inside the Nordic region, for that rule. MET's pages do not draw the region's border, so this
 * box is the app's own approximation, kept inside it on purpose: the mainland of Norway, Sweden, Finland and Denmark
 * (54.5°N–71.5°N, 4°E–31.5°E). A position outside the box — Iceland, Svalbard and the Faroe Islands too — waits the
 * longer time, which the rule always allows.
 */
export function inNordicBox(lat: number, lon: number): boolean {
  return lat >= 54.5 && lat <= 71.5 && lon >= 4 && lon <= 31.5
}

/** The wait for one position: 30 minutes inside the Nordic box, 3 hours anywhere else (an unreadable position too). */
export function weatherWaitMs(lat: number, lon: number): number {
  return inNordicBox(lat, lon) ? WEATHER_WAIT_MS.nordic : WEATHER_WAIT_MS.elsewhere
}

/**
 * The credit MET's licence asks for (api.met.no/doc/License: credit to "MET Norway", CC BY 4.0, a link to the licence).
 * One line for everything of MET's a weather screen shows: the forecast, the radar's rain line, the warnings and the
 * air quality forecast.
 */
export const MET_CREDIT = { what: 'Weather and air quality data', source: 'MET Norway', licence: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' } as const

export interface WeatherCurrent {
  temp:          number
  symbol:        string
  windSpeed:     number
  windDirection: string   // 8-point compass label, e.g. 'NW'
  humidity:      number
  pressure:      number   // hPa, sea level
  cloudCover:    number   // %
  precip1h:      number
}

export interface WeatherHour {
  time:   string  // 'HH:00'
  temp:   number
  symbol: string
  precip: number
}

export interface WeatherDay {
  date:   string  // 'yyyy-MM-dd'
  label:  string  // 'Mon', 'Tue', ...
  min:    number
  max:    number
  symbol: string  // midday symbol, most representative of the day
  precip: number  // total for the day
}

export interface WeatherData {
  current: WeatherCurrent
  /** The next 24 hourly points from now (cards show the first 12). */
  hours:   WeatherHour[]
  /** From tomorrow on — today is `current` + `today`. */
  daily:   WeatherDay[]
  /** Low and high for what is left of today, now included (null after the last point of the day). */
  today:   { min: number; max: number } | null
  /** When MET's forecast was fetched (ISO), so a card can say how fresh it is. */
  fetchedAt: string
  /** MET answered 203: this version of the forecast is being retired (the answer is still good). The details say so. */
  retiring?: boolean
}

type Timeseries = {
  time: string
  data: {
    instant: {
      details: {
        air_temperature:          number
        wind_speed:               number
        wind_from_direction?:     number
        relative_humidity:        number
        air_pressure_at_sea_level?: number
        cloud_area_fraction?:     number
      }
    }
    next_1_hours?: { summary: { symbol_code: string }; details: { precipitation_amount: number } }
    next_6_hours?: { summary: { symbol_code: string }; details: { precipitation_amount: number } }
  }
}

function symbol(s: Timeseries): string {
  return s.data.next_1_hours?.summary.symbol_code
      ?? s.data.next_6_hours?.summary.symbol_code
      ?? 'cloudy'
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
function degToCompass(deg: number): string {
  return COMPASS[Math.round(deg / 45) % 8]
}

function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Groups the raw series into calendar days (starting tomorrow — today is
// already covered by "current" + the 12h strip) and picks a representative
// midday symbol per day, so the forecast doesn't just show whatever the first
// hour of the day happens to be (e.g. clear at 00:00, rain all afternoon).
function computeDailyForecast(series: Timeseries[], daysAhead = 5): WeatherDay[] {
  const todayStr = localDateStr(new Date())
  const byDate = new Map<string, Timeseries[]>()
  for (const s of series) {
    const d = new Date(s.time)
    const key = localDateStr(d)
    if (key === todayStr) continue
    const bucket = byDate.get(key) ?? []
    bucket.push(s)
    byDate.set(key, bucket)
  }

  const days = [...byDate.entries()].slice(0, daysAhead)
  return days.map(([date, points]) => {
    const temps = points.map(p => p.data.instant.details.air_temperature)
    const precip = points.reduce((sum, p) => sum + (p.data.next_1_hours?.details.precipitation_amount ?? p.data.next_6_hours?.details.precipitation_amount ?? 0), 0)
    // Midday point (closest to 12:00 local) is the most representative symbol
    // for a compact day summary — midnight/early-morning symbols are misleading.
    const midday = points.reduce((best, p) => {
      const hour = new Date(p.time).getHours()
      const bestHour = new Date(best.time).getHours()
      return Math.abs(hour - 12) < Math.abs(bestHour - 12) ? p : best
    }, points[0])
    return {
      date,
      label: new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' }),
      min: Math.round(Math.min(...temps)),
      max: Math.round(Math.max(...temps)),
      symbol: symbol(midday),
      precip: Math.round(precip * 10) / 10,
    }
  })
}

export async function fetchWeather(lat: number, lon: number): Promise<WeatherData> {
  const res = await fetchWithin(15_000, 'The weather service', `${BASE}?lat=${weatherCoord(lat)}&lon=${weatherCoord(lon)}`)
  if (!res.ok) throw new Error(`Weather API ${res.status}`)
  const json = await jsonOf('The weather service', res) as { properties?: { timeseries?: Timeseries[] } } | null
  const series = json?.properties?.timeseries
  if (!Array.isArray(series) || !series.length) throw new Error('The weather service sent no forecast')

  const now   = Date.now()
  const future = series.filter(s => new Date(s.time).getTime() >= now - 30 * 60_000)
  const first  = future[0] ?? series[0]
  const d = first.data.instant.details

  const current: WeatherCurrent = {
    temp:          Math.round(d.air_temperature),
    symbol:        symbol(first),
    windSpeed:     Math.round(d.wind_speed),
    windDirection: d.wind_from_direction != null ? degToCompass(d.wind_from_direction) : '—',
    humidity:      Math.round(d.relative_humidity),
    pressure:      Math.round(d.air_pressure_at_sea_level ?? 0),
    cloudCover:    Math.round(d.cloud_area_fraction ?? 0),
    precip1h:      first.data.next_1_hours?.details.precipitation_amount ?? 0,
  }

  const hours: WeatherHour[] = future.slice(0, 24).map(s => {
    const dt = new Date(s.time)
    return {
      time:   `${String(dt.getHours()).padStart(2, '0')}:00`,
      temp:   Math.round(s.data.instant.details.air_temperature),
      symbol: symbol(s),
      precip: s.data.next_1_hours?.details.precipitation_amount ?? 0,
    }
  })

  const daily = computeDailyForecast(series)
  const todayKey = localDateStr(new Date())
  const todayTemps = future.filter(s => localDateStr(new Date(s.time)) === todayKey).map(s => s.data.instant.details.air_temperature)
  const today = todayTemps.length ? { min: Math.round(Math.min(...todayTemps)), max: Math.round(Math.max(...todayTemps)) } : null

  // 203: MET's notice that this version of the forecast is being retired — its terms: "this should be logged and/or
  // shown as a warning". The answer is still good; useWeather logs the notice once and the weather details say so.
  return { current, hours, daily, today, fetchedAt: new Date().toISOString(), retiring: res.status === 203 }
}

/** How many positions' last answers are remembered (a phone on the move asks for a new one about every 100 m). */
const REMEMBERED_POSITIONS = 20

/** `weatherReader`'s read, with what a screen and sign-out need of its memory. */
export interface WeatherReader {
  (lat: number, lon: number): Promise<WeatherData>
  /** The position's last answer while its wait still runs — a read now would ask nothing — else null. */
  kept(lat: number, lon: number): WeatherData | null
  /** Sign-out: drops every stored answer and every read under way (an answer that lands afterwards is not stored). */
  forget(): void
}

/**
 * A weather read that never repeats a position's request sooner than MET allows (`weatherWaitMs`, counted from when
 * the request was sent): inside the wait it gives the last answer back and asks nothing, whoever asked — the timer, the
 * app coming to the front, Refresh, a second screen. The answers are kept in memory only: where the phone is never
 * goes to the device (`shared/query/persistRules.ts`), and `forget` empties the memory when the account signs out. A
 * request that failed is not remembered, so it may be tried again as before. `ask` and `now` are arguments so
 * scripts/verify-weather-wait.cjs can run it.
 */
export function weatherReader(ask: (lat: number, lon: number) => Promise<WeatherData> = fetchWeather, now: () => number = Date.now): WeatherReader {
  const last = new Map<string, { askedAt: number; answer: WeatherData }>()
  const underway = new Map<string, Promise<WeatherData>>()
  // Counts the forgets: a read that began before one does not store its answer after it.
  let forgets = 0
  const keyOf = (lat: number, lon: number) => `${lat},${lon}`
  const kept = (lat: number, lon: number): WeatherData | null => {
    const held = last.get(keyOf(lat, lon))
    return held && now() - held.askedAt < weatherWaitMs(lat, lon) ? held.answer : null
  }
  const read = (lat: number, lon: number): Promise<WeatherData> => {
    const key = keyOf(lat, lon)
    const held = kept(lat, lon)
    if (held) return Promise.resolve(held)
    // Two reads at the same moment share the one request.
    const running = underway.get(key)
    if (running) return running
    const askedAt = now()
    const began = forgets
    const request: Promise<WeatherData> = ask(lat, lon).then(answer => {
      if (began !== forgets) return answer
      last.delete(key)
      last.set(key, { askedAt, answer })
      if (last.size > REMEMBERED_POSITIONS) last.delete(last.keys().next().value as string)
      return answer
    }).finally(() => { if (underway.get(key) === request) underway.delete(key) })
    underway.set(key, request)
    return request
  }
  return Object.assign(read, { kept, forget: () => { forgets++; last.clear(); underway.clear() } })
}

/** The hourly points from the current hour on: the list was made when the
 *  forecast was fetched, so the hours that have passed since are dropped. */
export function hoursFromNow(w: WeatherData, now = Date.now()): WeatherHour[] {
  const passed = Math.max(0, Math.floor((now - new Date(w.fetchedAt ?? now).getTime()) / 3_600_000))
  return w.hours.slice(passed)
}

const ICON_MAP: Record<string, string> = {
  clearsky_day: '☀️', clearsky_night: '🌙', clearsky_polartwilight: '🌅',
  fair_day: '🌤', fair_night: '🌤', fair_polartwilight: '🌤',
  partlycloudy_day: '⛅', partlycloudy_night: '⛅', partlycloudy_polartwilight: '⛅',
  cloudy: '☁️', fog: '🌫',
  rainshowers_day: '🌦', rainshowers_night: '🌧', rainshowers_polartwilight: '🌧',
  rainshowersandthunder_day: '⛈', rainshowersandthunder_night: '⛈',
  sleetshowers_day: '🌨', sleetshowers_night: '🌨',
  snowshowers_day: '🌨', snowshowers_night: '❄️',
  rain: '🌧', heavyrain: '⛈', heavyrainandthunder: '⛈',
  lightrain: '🌧', lightrainandthunder: '🌩',
  sleet: '🌨', heavysleet: '🌨', lightsleet: '🌨',
  snow: '❄️', heavysnow: '❄️', lightsnow: '🌨',
  rainandthunder: '⛈', snowandthunder: '⛈',
}

export function weatherIcon(code: string): string {
  return ICON_MAP[code] ?? ICON_MAP[code.replace(/_day|_night|_polartwilight/, '')] ?? '🌡️'
}

export function weatherLabel(code: string): string {
  const base = code.replace(/_day|_night|_polartwilight/, '')
  const labels: Record<string, string> = {
    clearsky: 'Clear sky', fair: 'Fair', partlycloudy: 'Partly cloudy',
    cloudy: 'Cloudy', fog: 'Foggy', rainshowers: 'Rain showers',
    rainshowersandthunder: 'Thundershowers', sleetshowers: 'Sleet showers',
    snowshowers: 'Snow showers', rain: 'Rain', heavyrain: 'Heavy rain',
    lightrain: 'Light rain', lightrainandthunder: 'Light rain & thunder',
    sleet: 'Sleet', heavysleet: 'Heavy sleet', lightsleet: 'Light sleet',
    snow: 'Snow', heavysnow: 'Heavy snow', lightsnow: 'Light snow',
    rainandthunder: 'Rain & thunder', heavyrainandthunder: 'Storm',
  }
  return labels[base] ?? base.replace(/_/g, ' ')
}
