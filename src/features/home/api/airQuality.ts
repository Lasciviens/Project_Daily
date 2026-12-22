// Air quality — MET's Airqualityforecast answer for one position in Norway, as the one line Home shows. Pure: no
// request, no clock of its own (scripts/verify-weather-extras.cjs runs it). Fields and their shapes:
// docs/integrations/met.md → Airqualityforecast.

import type { Tone } from '../../../shared/ui/Tone'

const HOUR = 60 * 60_000

/** One hour of the forecast: MET's index (1 up to 5) and, when the answer names one, the main pollutant. */
export interface AirHour { at: number; aqi: number; main: string | null }

/** What a screen shows: the index in MET's own words. */
export interface AirQuality {
  /** "Low" · "Medium" · "High" · "Very high" (`text` in MET's aqi_description). */
  text: string
  /** "Little health risk" … (`short_description_EN` there). */
  risk: string
  tone: Tone
  /** "PM10" — only when the answer names it as the reason. */
  main: string | null
}

/**
 * MET's own classes of its index (https://api.met.no/weatherapi/airqualityforecast/0.1/aqi_description, the `AQI`
 * entry, read 22.12.2026): class 1 up to 2.0, class 2 from 2.0, class 3 from 3.0, class 4 from 4.0 — with MET's
 * English words for each (`text`, `short_description_EN`), the first letter made a capital.
 */
const CLASSES: readonly { from: number; text: string; risk: string; tone: Tone }[] = [
  { from: 4, text: 'Very high', risk: 'Serious health risk', tone: 'danger' },
  { from: 3, text: 'High', risk: 'High health risk', tone: 'danger' },
  { from: 2, text: 'Medium', risk: 'Moderate health risk', tone: 'warn' },
  { from: 1, text: 'Low', risk: 'Little health risk', tone: 'success' },
]

/** The pollutants an answer may name as the reason (MET's `filter_vars` list), as the owner reads them. */
const POLLUTANT: Record<string, string> = {
  pm10_concentration: 'PM10', pm25_concentration: 'PM2.5', no2_concentration: 'NO₂', o3_concentration: 'O₃', so2_concentration: 'SO₂',
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The hourly points of one answer (`data.time[]`), oldest first; an empty list for another shape. A point is kept
 * when it has a time and an index from 1 to 5; the answer's last entry is a whole day's summary (its `to` is a day
 * after its `from`) and is left out. Every field is checked: the answer is input.
 */
export function parseAirQuality(json: unknown): AirHour[] {
  const time = isRecord(json) && isRecord(json.data) && Array.isArray(json.data.time) ? json.data.time : []
  const out: AirHour[] = []
  for (const entry of time.slice(0, 200)) {
    if (!isRecord(entry)) continue
    const from = typeof entry.from === 'string' ? Date.parse(entry.from) : NaN
    const to = typeof entry.to === 'string' ? Date.parse(entry.to) : NaN
    const index = isRecord(entry.variables) && isRecord(entry.variables.AQI) ? entry.variables.AQI.value : undefined
    if (!Number.isFinite(from) || !Number.isFinite(to) || to - from > HOUR) continue
    if (typeof index !== 'number' || !Number.isFinite(index) || index < 1 || index > 5) continue
    const named = isRecord(entry.reason) && Array.isArray(entry.reason.variables) ? entry.reason.variables : []
    const known = named.find((v): v is string => typeof v === 'string' && Object.hasOwn(POLLUTANT, v))
    out.push({ at: from, aqi: index, main: known ? POLLUTANT[known] : null })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** The hour that holds `now` (the last point at or before it, no more than 90 minutes old), in MET's words; else null. */
export function airNow(hours: readonly AirHour[], now: number): AirQuality | null {
  let current: AirHour | null = null
  for (const h of hours) if (h.at <= now) current = h
  if (!current || now - current.at > 1.5 * HOUR) return null
  const cls = CLASSES.find(c => current.aqi >= c.from)
  return cls ? { text: cls.text, risk: cls.risk, tone: cls.tone, main: current.main } : null
}
