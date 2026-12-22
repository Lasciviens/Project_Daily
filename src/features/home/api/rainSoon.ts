// Rain soon — one short line from MET's Nowcast (radar, the next two hours, a point every 5 minutes), by fixed rules.
// Pure: no request, no clock of its own (scripts/verify-weather-extras.cjs runs it). Fields and their shapes:
// docs/integrations/met.md → Nowcast.

import { formatTime } from '../../../shared/utils/dateFormat'

const MIN = 60_000

/** One radar point: when (ms since 1970) and how hard it falls then (mm an hour). */
export interface RainPoint { at: number; rate: number }

export type Falling = 'Rain' | 'Sleet' | 'Snow'

export interface Nowcast {
  /** When MET made this nowcast (`meta.updated_at`). */
  updatedAt: number
  points: RainPoint[]
  /** What is falling, from the first point's own symbol, else its temperature. */
  falling: Falling
}

/** A line and the moment it stops being true (the time it names): a screen drops it then, until the next read. */
export interface RainSoon { line: string; until: number }

/** From this rate a point counts as wet (mm an hour): the app's own line between a trace on the radar and rain. */
export const WET_MM_H = 0.1
/** A nowcast older than this says nothing (a copy that waited in a cache): radar is about the next minutes. */
export const NOWCAST_MAX_AGE_MS = 20 * MIN
/** Fewer points ahead than this (half an hour) is too little to say anything. */
const MIN_POINTS_AHEAD = 6
/** "For the next 2 hours" needs the points to reach this far. */
const WHOLE_SPAN_MS = 90 * MIN
/** How many points are read (MET sends 23). */
const MAX_POINTS = 48

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const at = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, key) => (isRecord(o) ? o[key] : undefined), v)

function fallingOf(symbol: unknown, temperature: unknown): Falling {
  const code = typeof symbol === 'string' ? symbol.toLowerCase() : ''
  if (code.includes('snow')) return 'Snow'
  if (code.includes('sleet')) return 'Sleet'
  if (code.includes('rain')) return 'Rain'
  return typeof temperature === 'number' && Number.isFinite(temperature) && temperature <= 0 ? 'Snow' : 'Rain'
}

/**
 * MET's answer as radar points, or null when it says nothing usable: no radar here (`radar_coverage` is anything but
 * "ok" — "temporarily unavailable", "no coverage"), no points, or another shape. Every field is checked: the answer is
 * input.
 */
export function parseNowcast(json: unknown): Nowcast | null {
  if (at(json, 'properties', 'meta', 'radar_coverage') !== 'ok') return null
  const updated = at(json, 'properties', 'meta', 'updated_at')
  const updatedAt = typeof updated === 'string' ? Date.parse(updated) : NaN
  const series = at(json, 'properties', 'timeseries')
  if (!Number.isFinite(updatedAt) || !Array.isArray(series)) return null
  const points: RainPoint[] = []
  for (const entry of series.slice(0, MAX_POINTS)) {
    const time = at(entry, 'time')
    const when = typeof time === 'string' ? Date.parse(time) : NaN
    const rate = at(entry, 'data', 'instant', 'details', 'precipitation_rate')
    if (Number.isFinite(when) && typeof rate === 'number' && Number.isFinite(rate) && rate >= 0) points.push({ at: when, rate: Math.min(rate, 500) })
  }
  if (points.length === 0) return null
  points.sort((a, b) => a.at - b.at)
  const first = series[0]
  return {
    updatedAt,
    points,
    falling: fallingOf(at(first, 'data', 'next_1_hours', 'summary', 'symbol_code'), at(first, 'data', 'instant', 'details', 'air_temperature')),
  }
}

const wet = (p: RainPoint | undefined) => !!p && p.rate >= WET_MM_H

/**
 * The line, or null when it is dry (or there is too little to go on):
 * - dry now, wet later: "Rain from 14:20" — the first of two wet points in a row (one wet point alone is a blip);
 * - wet now, dry later: "Rain stops 14:40" — the first of two dry points in a row;
 * - wet now and to the end of the points: "Rain for the next 2 hours".
 * "Now" is the last point at or before `now`. Times are the points' own (every 5 minutes), HH:MM. `Rain` is `Sleet`
 * or `Snow` when the nowcast says so.
 */
export function rainSoonLine(nowcast: Nowcast, now: number): RainSoon | null {
  if (now - nowcast.updatedAt > NOWCAST_MAX_AGE_MS) return null
  const all = nowcast.points
  let current = 0
  while (current + 1 < all.length && all[current + 1].at <= now) current++
  // The last point passed long ago: every point is behind us.
  if (now - all[current].at > 10 * MIN) return null
  const ahead = all.slice(current)
  if (ahead.length < MIN_POINTS_AHEAD) return null
  const word = nowcast.falling
  if (!wet(ahead[0])) {
    const start = ahead.findIndex((p, i) => i > 0 && wet(p) && (wet(ahead[i + 1]) || i === ahead.length - 1))
    if (start < 0) return null
    return { line: `${word} from ${formatTime(ahead[start].at)}`, until: ahead[start].at }
  }
  const stop = ahead.findIndex((p, i) => i > 0 && !wet(p) && (!wet(ahead[i + 1]) || i === ahead.length - 1))
  if (stop >= 0) return { line: `${word} stops ${formatTime(ahead[stop].at)}`, until: ahead[stop].at }
  if (ahead[ahead.length - 1].at - now < WHOLE_SPAN_MS) return null
  return { line: `${word} for the next 2 hours`, until: now + 30 * MIN }
}
