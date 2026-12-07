import type { TransitPlace, TripPattern } from './api/ruterApi'
import type { UserTransitStop } from './api/transitStoreApi'
import { findPlace } from './transitPlaces'

// A trip to or from work logs the work day (migration 222; owner, 07.12.2026: "if i pick route from transport section
// on the app that is from/to work than the app should understand this is time i left/went. Left time is when the
// transport starts, went to job is when i arrive to work."). The trip's end is matched to the saved Work place by the
// exact place the planner was given — the saved stop's id, or an address favourite's own coordinates — never by its
// name. The times are EnTur's (input): checked here, and again by the database (app_work_trip). Pure —
// scripts/verify-work-log.cjs runs it.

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

/** A trip planned to the saved Work place is going to work; one planned from it is leaving; anything else, neither. */
export function workDirectionOf(from: TransitPlace | null | undefined, to: TransitPlace | null | undefined,
  stops: readonly UserTransitStop[]): WorkDirection | null {
  const work = findPlace(stops, 'work')
  if (!work) return null
  const fromWork = isSavedPlace(from, work)
  const toWork = isSavedPlace(to, work)
  if (fromWork === toWork) return null
  return toWork ? 'to' : 'from'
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
