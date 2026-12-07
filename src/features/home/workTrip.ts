import type { TransitPlace, TripPattern } from './api/ruterApi'
import type { UserTransitStop } from './api/transitStoreApi'
import { findPlace } from './transitPlaces'

// A trip to or from work logs the work day (migration 222; owner, 07.12.2026: "if i pick route from transport section
// on the app that is from/to work than the app should understand this is time i left/went. Left time is when the
// transport starts, went to job is when i arrive to work."). The trip's end is matched to the saved Work place by the
// exact place the planner was given — the saved stop's id, or an address favourite's own coordinates — never by its
// name; a trip starting within 300 m of Work counts as leaving it (startsAtWork). The times are EnTur's (input):
// checked here, and again by the database (app_work_trip). Pure — scripts/verify-work-log.cjs runs it.

export type WorkDirection = 'to' | 'from'

export const WORK_TRIP_WORD: Record<WorkDirection, { label: string; tip: string }> = {
  to: { label: 'Going', tip: 'Log this trip as going to work' },
  from: { label: 'Leaving', tip: 'Log this trip as leaving work' },
}

/** The planner's place for a saved stop is exactly that stop: its NSR id, or an address favourite's coordinates. */
export function isSavedPlace(place: TransitPlace | null | undefined, stop: UserTransitStop | null | undefined): boolean {
  if (!place || !stop) return false
  if (stop.stop_id.startsWith('NSR:')) return place.kind === 'stop' && place.id === stop.stop_id
  return place.kind === 'coords' && stop.lat != null && stop.lon != null && place.lat === stop.lat && place.lon === stop.lon
}

export interface LatLon { lat: number; lon: number }

/** How near the saved Work place a trip may start and still be leaving work (owner, 07.12.2026: "Yes, within ~300 m"). */
export const NEAR_WORK_M = 300
const EARTH_RADIUS_M = 6_371_000

const isLatLon = (p: LatLon | null | undefined): p is LatLon =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180

/** Great-circle (haversine) distance in metres. */
export function distanceM(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * The trip starts at Work: the saved Work place exactly, or — Home's To home card plans from the phone's location —
 * a position within 300 m of Work's (owner, 07.12.2026, asked "Should a trip that starts within about 300 m of your
 * saved Work stop count as 'leaving work'?": "Yes, within ~300 m"). Work's position is an address favourite's own
 * coordinates, else `workAt` (the saved stop's position from EnTur). No position on either side: only the exact match.
 */
export function startsAtWork(from: TransitPlace | null | undefined, work: UserTransitStop, workAt: LatLon | null = null): boolean {
  if (isSavedPlace(from, work)) return true
  if (!from || from.kind !== 'coords') return false
  const at = work.lat != null && work.lon != null ? { lat: work.lat, lon: work.lon } : workAt
  if (!isLatLon(from) || !isLatLon(at)) return false
  return distanceM(from, at) <= NEAR_WORK_M
}

/**
 * A trip planned to the saved Work place is going to work (from anywhere but Work itself); one that starts at Work
 * (`startsAtWork`) is leaving; anything else, neither. Going needs no "near Home" rule: it is decided by the trip's
 * end, so Home's To work card from the phone's location is going already.
 */
export function workDirectionOf(from: TransitPlace | null | undefined, to: TransitPlace | null | undefined,
  stops: readonly UserTransitStop[], workAt: LatLon | null = null): WorkDirection | null {
  const work = findPlace(stops, 'work')
  if (!work) return null
  if (isSavedPlace(to, work)) return isSavedPlace(from, work) ? null : 'to'
  return startsAtWork(from, work, workAt) ? 'from' : null
}

const OSLO_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** An instant's day (YYYY-MM-DD) and time (HH:MM) on Oslo's clock — the database's own day for the log. */
export function osloClock(ms: number): { day: string; time: string } {
  const p = Object.fromEntries(OSLO_PARTS.formatToParts(new Date(ms)).map(x => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

export interface WorkTripRequest { day: string; direction: WorkDirection; at: string }

const DAY_MS = 24 * 60 * 60_000

/**
 * What the trip logs: going → its arrival, leaving → its start, on that time's Oslo day. Null when EnTur's time isn't
 * a real time, or is more than a day ahead (the database refuses the same).
 */
export function workTripRequest(trip: Pick<TripPattern, 'departure' | 'arrival'>, direction: WorkDirection, now: number = Date.now()): WorkTripRequest | null {
  const raw = direction === 'to' ? trip.arrival : trip.departure
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return null
  const ms = Date.parse(raw)
  if (!Number.isFinite(ms) || ms > now + DAY_MS) return null
  return { day: osloClock(ms).day, direction, at: new Date(ms).toISOString() }
}
