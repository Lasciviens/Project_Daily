// Where a departure's vehicle is, in a rider's words — the rules, pure and import-free
// (scripts/verify-entur-vehicles.cjs). The service, its fields and what was seen live:
// docs/integrations/entur.md → Vehicle Positions.

/** One call of a run as the Journey Planner sent it (ruterApi.JourneyCall): unchecked. */
export interface RawCall { id?: unknown; date?: unknown; position?: unknown; quayId?: unknown }

/** A vehicle's run, seen from the stop where the owner meets it. */
export interface RunAt {
  id:     string          // RUT:ServiceJourney:…
  date:   string          // the run's operating day, YYYY-MM-DD
  /** The stop's place on the run, counted from 1 (the Journey Planner counts from 0), or null when unknown. */
  order:  number | null
  quayId: string | null   // NSR:Quay:…
}

const RUN_ID = /^[A-Z]{3}:ServiceJourney:[\w.:-]{1,120}$/
const DAY    = /^\d{4}-\d{2}-\d{2}$/
const QUAY   = /^NSR:Quay:\d{1,12}$/

/** A call the vehicle service can be asked about, or null: Entur's answer is input, so only exact shapes pass. */
export function runAt(call: RawCall | null | undefined): RunAt | null {
  if (!call || typeof call.id !== 'string' || !RUN_ID.test(call.id)) return null
  if (typeof call.date !== 'string' || !DAY.test(call.date)) return null
  const p = call.position
  return {
    id: call.id, date: call.date,
    order: typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < 1000 ? p + 1 : null,
    quayId: typeof call.quayId === 'string' && QUAY.test(call.quayId) ? call.quayId : null,
  }
}

export const runKey = (run: { id: string; date: string }): string => `${run.id}|${run.date}`

/** At most this many runs in one question: the departures on screen, soonest first. */
export const MAX_RUNS = 12

/** The question for the calls on screen: each run once, the first MAX_RUNS, in a stable order (the query key). */
export function runsAsked(calls: readonly (RawCall | null | undefined)[]): { key: string; runs: { id: string; date: string }[] } {
  const seen = new Map<string, { id: string; date: string }>()
  for (const call of calls) {
    const run = runAt(call)
    if (!run || seen.has(runKey(run))) continue
    if (seen.size >= MAX_RUNS) break
    seen.set(runKey(run), { id: run.id, date: run.date })
  }
  const keys = [...seen.keys()].sort()
  return { key: keys.join(','), runs: keys.map(k => seen.get(k)!) }
}

/** A vehicle silent for longer than this is not asked for (`maxDataAge`), and not shown. */
export const VEHICLE_MAX_AGE_MS = 3 * 60_000

/**
 * The one question (a constant; the runs travel as variables). Fields: docs/integrations/entur.md.
 * `maxDataAge` leaves out a vehicle that has stopped reporting (a finished run stays in the feed for hours).
 */
export const VEHICLES_QUERY = `query($runs: [ServiceJourneyIdAndDate]) {
  vehicles(serviceJourneyIdAndDates: $runs, maxDataAge: "PT3M") {
    serviceJourney { id date }
    lastUpdated
    vehicleStatus
    delay
    occupancyStatus
    monitoredCall { stopPointRef order vehicleAtStop }
  }
}`

/** One vehicle as the app reads it: every field checked, anything else dropped. */
export interface Vehicle {
  at:        number          // when it last reported (ms)
  status:    string | null   // Entur's vehicleStatus
  delaySec:  number | null   // behind (+) or ahead of (−) its timetable
  occupancy: string | null   // Entur's occupancyStatus
  /** The stop it is at, or is heading for. */
  call:      { quayId: string | null; order: number | null; atStop: boolean } | null
}

const OVER = new Set(['COMPLETED', 'CANCELLED'])

/** The answer's vehicles by run (`runKey`): the one that reported last; a finished run's vehicle is left out. */
export function parseVehicles(json: unknown): Record<string, Vehicle> {
  const list = (json as { data?: { vehicles?: unknown } } | null)?.data?.vehicles
  const out: Record<string, Vehicle> = {}
  if (!Array.isArray(list)) return out
  for (const raw of list) {
    const v = raw as {
      serviceJourney?: { id?: unknown; date?: unknown } | null; lastUpdated?: unknown; vehicleStatus?: unknown
      delay?: unknown; occupancyStatus?: unknown; monitoredCall?: { stopPointRef?: unknown; order?: unknown; vehicleAtStop?: unknown } | null
    } | null
    const run = runAt(v?.serviceJourney)
    if (!v || !run) continue
    const at = typeof v.lastUpdated === 'string' ? Date.parse(v.lastUpdated) : NaN
    if (!Number.isFinite(at)) continue
    const status = typeof v.vehicleStatus === 'string' ? v.vehicleStatus : null
    if (status && OVER.has(status)) continue
    const key = runKey(run)
    if (out[key] && out[key].at >= at) continue
    const mc = v.monitoredCall
    const order = mc?.order
    out[key] = {
      at, status,
      delaySec: typeof v.delay === 'number' && Number.isFinite(v.delay) ? v.delay : null,
      occupancy: typeof v.occupancyStatus === 'string' ? v.occupancyStatus : null,
      call: mc && typeof mc === 'object' ? {
        quayId: typeof mc.stopPointRef === 'string' && QUAY.test(mc.stopPointRef) ? mc.stopPointRef : null,
        order: typeof order === 'number' && Number.isInteger(order) && order >= 1 && order < 1000 ? order : null,
        atStop: mc.vehicleAtStop === true,
      } : null,
    }
  }
  return out
}

/**
 * How many stops the vehicle has left to the owner's stop, counting that stop: 0 = it stands there, 1 = the next
 * one it reaches is the owner's, below 0 = it has left. Null when the answer doesn't say.
 *
 * The vehicle names the stop it is at or heading for by its place on the run (`order`, from 1) and by its quay.
 * The Journey Planner counts the same places from 0 (seen live on 15 runs of three operators), so the owner's
 * stop is its position + 1. Where the two numbers meet — the vehicle's stop IS the owner's — the quays must
 * agree too; if they don't, the numbering is off for this run and nothing is said.
 */
export function stopsToGo(run: RunAt, v: Vehicle): number | null {
  if (v.status === 'ASSIGNED' || v.status === 'OFF_ROUTE') return null
  // Waiting where its run begins: the first stop, whatever stop it will head for next.
  if (v.status === 'AT_ORIGIN') return run.order == null ? null : run.order - 1
  const call = v.call
  if (!call) return null
  const sameQuay = !!call.quayId && call.quayId === run.quayId
  if (call.order == null || run.order == null) return sameQuay ? (call.atStop ? 0 : 1) : null
  const knownQuays = !!call.quayId && !!run.quayId
  if (knownQuays && sameQuay !== (call.order === run.order)) return null
  const left = run.order - call.order + (call.atStop ? 0 : 1)
  return left <= 0 && !call.atStop ? -1 : left
}

/** Entur's occupancy values (SIRI) in a rider's words; `noData`, and a value not listed, say nothing. */
const SEATS: Readonly<Record<string, string>> = {
  empty: 'Many seats', manySeatsAvailable: 'Many seats', seatsAvailable: 'Seats free', fewSeatsAvailable: 'Few seats',
  standingRoomOnly: 'Standing only', standingAvailable: 'Standing only',
  crushedStandingRoomOnly: 'Full', full: 'Full', notAcceptingPassengers: 'Not boarding',
}

/** How full, or undefined when the data doesn't say. */
export const seatsWords = (occupancy: string | null): string | undefined =>
  (occupancy && Object.hasOwn(SEATS, occupancy) ? SEATS[occupancy] : undefined)

/** "3 min late" / "2 min early" from a minute up (the difference cut to whole minutes), else undefined. */
export function delayWords(delaySec: number | null): string | undefined {
  if (delaySec == null || Math.abs(delaySec) < 60 || Math.abs(delaySec) > 12 * 3600) return undefined
  return `${Math.floor(Math.abs(delaySec) / 60)} min ${delaySec > 0 ? 'late' : 'early'}`
}

function placeWords(left: number | null): string | undefined {
  if (left == null || left > 200) return undefined
  if (left < 0) return 'Left the stop'
  if (left === 0) return 'At the stop'
  return `${left} stop${left === 1 ? '' : 's'} away`
}

/** An answer read longer ago than this is no longer shown: the reads stopped (no network, a 429's wait). */
export const READ_MAX_AGE_MS = 90_000

const two = (n: number): string => String(n).padStart(2, '0')

/**
 * The line under a departure: where its vehicle is, its delay from a minute up, how full it is — each only when
 * the vehicle said so. Null when no vehicle is known for the run, when nothing is worth saying, or when what is
 * known is too old (`readAt`: when the answer was read; the vehicle's own report: VEHICLE_MAX_AGE_MS).
 */
export function vehicleWords(run: RunAt, v: Vehicle | undefined, now: number, readAt: number): { parts: string[]; text: string; reported: string } | null {
  if (!v || now - readAt > READ_MAX_AGE_MS || now - v.at > VEHICLE_MAX_AGE_MS + READ_MAX_AGE_MS) return null
  const left = stopsToGo(run, v)
  const place = placeWords(left)
  // A vehicle that has left needs no more words; one still waiting at its first stop has no delay yet.
  const delay = v.status === 'AT_ORIGIN' || v.status === 'ASSIGNED' ? undefined : delayWords(v.delaySec)
  const said = left != null && left < 0 ? [place] : [place, delay, seatsWords(v.occupancy)]
  const parts = said.filter((p): p is string => !!p)
  if (parts.length === 0) return null
  const at = new Date(v.at)
  return { parts, text: parts.join(' · '), reported: `${two(at.getHours())}:${two(at.getMinutes())}` }
}
