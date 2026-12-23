// Where a departure's vehicle is, in a rider's words — the rules, pure; the one import is the app's date format,
// itself import-free (scripts/verify-entur-vehicles.cjs). The service, its fields and what was seen live:
// docs/integrations/entur.md → Vehicle Positions.

import { formatTime } from '../../../shared/utils/dateFormat'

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

/**
 * The question for the calls on screen: each run once, the first MAX_RUNS, in the order given (soonest first);
 * `key` names the same set whatever its order (the query key).
 */
export function runsAsked(calls: readonly (RawCall | null | undefined)[]): { key: string; runs: { id: string; date: string }[] } {
  const seen = new Map<string, { id: string; date: string }>()
  for (const call of calls) {
    const run = runAt(call)
    if (!run || seen.has(runKey(run))) continue
    if (seen.size >= MAX_RUNS) break
    seen.set(runKey(run), { id: run.id, date: run.date })
  }
  return { key: [...seen.keys()].sort().join(','), runs: [...seen.values()] }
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
  for (const raw of list.slice(0, MAX_VEHICLES_READ)) {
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

// ─── The second source: a run's recorded stops (owner, 22.12.2026: "A and B") ─────────────────────────────────
// Ruter sends Entur no vehicle positions, but the same service keeps each run's timetable as it is driven: a stop
// the vehicle has left is a call of `callType: "RECORDED"` with the time it left. That is a record, not a position —
// so the line says when ("2 stops away at 17:26"), is read only for runs with no live vehicle, and is shown only
// while the run is still reporting (RECORD_MAX_AGE_MS).

/** At most this many runs' records in one question: an answer is about 3.3 kB a run, and not compressed. */
export const MAX_RECORD_RUNS = 6

/**
 * A run's records are shown only if the run reported (`lastUpdated`) at most this long before the answer was read.
 * From 21 Ruter runs seen live on 22.12.2026: the 16 that had reported within a minute all fitted their departure;
 * of the 5 that hadn't, 4 (metro runs, silent for 70 s to 5 min) were at least a stop behind where they must have been.
 */
export const RECORD_MAX_AGE_MS = 60_000

// Entur's answer is input: however long its lists are, only this much of them is read. A question names at most
// MAX_RUNS runs and two vehicles were seen for one run, so 50 entries hold every vehicle the screen can use; the
// longest run seen had 46 stops, so 300 calls cover any run.
export const MAX_VEHICLES_READ = 50
export const MAX_RECORDS_READ = MAX_RECORD_RUNS * 2
export const MAX_CALLS_READ = 300

/** The second question (a constant; the runs are variables): only what the rule reads. */
export const RECORDS_QUERY = `query($runs: [ServiceJourneyIdAndDate]) {
  timetables(serviceJourneyIdAndDates: $runs) {
    serviceJourney { id date }
    lastUpdated
    cancellation
    calls { order callType stopPoint { id } actualDepartureTime }
  }
}`

/** The runs to ask records for: those with no live vehicle, soonest first, MAX_RECORD_RUNS at most. */
export function recordRunsAsked<T extends { id: string; date: string }>(runs: readonly T[], vehicles: Readonly<Record<string, Vehicle>>): T[] {
  return runs.filter(run => !Object.hasOwn(vehicles, runKey(run))).slice(0, MAX_RECORD_RUNS)
}

/** One run's timetable as driven: when the run last reported, and its stops in order. */
export interface StopRecord {
  at:    number   // lastUpdated (ms)
  calls: { order: number; quayId: string | null; leftAt: number | null }[]   // leftAt: when the vehicle was recorded leaving
}

/** The answer's records by run; a cancelled run, and anything in another form, is left out. */
export function parseRecords(json: unknown): Record<string, StopRecord> {
  const list = (json as { data?: { timetables?: unknown } } | null)?.data?.timetables
  const out: Record<string, StopRecord> = {}
  if (!Array.isArray(list)) return out
  for (const raw of list.slice(0, MAX_RECORDS_READ)) {
    const t = raw as { serviceJourney?: { id?: unknown; date?: unknown } | null; lastUpdated?: unknown; cancellation?: unknown; calls?: unknown } | null
    const run = runAt(t?.serviceJourney)
    if (!t || !run || t.cancellation === true || !Array.isArray(t.calls)) continue
    const at = typeof t.lastUpdated === 'string' ? Date.parse(t.lastUpdated) : NaN
    if (!Number.isFinite(at)) continue
    const calls: StopRecord['calls'] = []
    for (const c of t.calls.slice(0, MAX_CALLS_READ) as ({ order?: unknown; callType?: unknown; stopPoint?: { id?: unknown } | null; actualDepartureTime?: unknown } | null)[]) {
      const order = c?.order
      if (!c || typeof order !== 'number' || !Number.isInteger(order) || order < 1 || order >= 1000) continue
      const left = c.callType === 'RECORDED' && typeof c.actualDepartureTime === 'string' ? Date.parse(c.actualDepartureTime) : NaN
      const quay = c.stopPoint?.id
      calls.push({ order, quayId: typeof quay === 'string' && QUAY.test(quay) ? quay : null, leftAt: Number.isFinite(left) ? left : null })
    }
    if (out[runKey(run)] && out[runKey(run)].at >= at) continue
    out[runKey(run)] = { at, calls }
  }
  return out
}

/**
 * What the record says about the owner's stop: how many stops were left, counting that stop, when the vehicle was
 * last recorded leaving one (`left` below 1: it had left the owner's stop), and when that was. Null when the run has
 * no recorded stop yet, or when the record's stop numbers don't fit the Journey Planner's (the quay at the owner's
 * number must be the owner's quay: seen live on 23 of 23 Ruter runs).
 */
export function recordAt(run: RunAt, record: StopRecord): { left: number; at: number } | null {
  const sameQuay = record.calls.filter(c => !!run.quayId && c.quayId === run.quayId)
  const own = run.order != null ? record.calls.find(c => c.order === run.order) : sameQuay.length === 1 ? sameQuay[0] : undefined
  if (!own) return null
  if (run.order != null && run.quayId && own.quayId && own.quayId !== run.quayId) return null
  let last: StopRecord['calls'][number] | null = null
  for (const c of record.calls) if (c.leftAt != null && (!last || c.order > last.order)) last = c
  if (!last || last.leftAt == null) return null
  const left = own.order - last.order
  return left >= 1 ? { left, at: last.leftAt } : { left: 0, at: own.leftAt ?? last.leftAt }
}

/** An answer read longer ago than this is no longer shown: the reads stopped (no network, a 429's wait). */
export const READ_MAX_AGE_MS = 90_000

/**
 * The line under a departure: where its vehicle is, its delay from a minute up, how full it is — each only when
 * the vehicle said so. Null when no vehicle is known for the run, when nothing is worth saying, or when what is
 * known is too old (`readAt`: when the answer was read; the vehicle's own report: VEHICLE_MAX_AGE_MS).
 * `delayShown`: the row above already shows the delay (the board's struck-through time), so the line leaves its
 * own out instead of saying it twice. Times are HH:MM on the device's clock (`formatTime`).
 */
export function vehicleWords(run: RunAt, v: Vehicle | undefined, now: number, readAt: number, delayShown = false): { parts: string[]; text: string; reported: string } | null {
  if (!v || now - readAt > READ_MAX_AGE_MS || now - v.at > VEHICLE_MAX_AGE_MS + READ_MAX_AGE_MS) return null
  const left = stopsToGo(run, v)
  const place = placeWords(left)
  // A vehicle that has left needs no more words; one still waiting at its first stop has no delay yet.
  const delay = delayShown || v.status === 'AT_ORIGIN' || v.status === 'ASSIGNED' ? undefined : delayWords(v.delaySec)
  const said = left != null && left < 0 ? [place] : [place, delay, seatsWords(v.occupancy)]
  const parts = said.filter((p): p is string => !!p)
  if (parts.length === 0) return null
  return { parts, text: parts.join(' · '), reported: formatTime(v.at) }
}

/**
 * The line for a run with no live vehicle, from its recorded stops: "2 stops away at 17:26" — where it was when it
 * was last recorded, with that time, never a claim about now — or "Left the stop at 17:26". Null without a record,
 * before the run's first recorded stop, when the run had been silent for more than RECORD_MAX_AGE_MS as the answer
 * was read (an old record can be stops behind), or when the answer itself is too old.
 */
export function recordWords(run: RunAt, record: StopRecord | undefined, now: number, readAt: number): { parts: string[]; text: string; reported: string } | null {
  if (!record || now - readAt > READ_MAX_AGE_MS || readAt - record.at > RECORD_MAX_AGE_MS) return null
  const seen = recordAt(run, record)
  // A record from the future, or an hour old on a run that still reports, is not a record to repeat.
  if (!seen || seen.left > 200 || seen.at - readAt > 60_000 || readAt - seen.at > 3600_000) return null
  const text = seen.left < 1 ? `Left the stop at ${formatTime(seen.at)}` : `${seen.left} stop${seen.left === 1 ? '' : 's'} away at ${formatTime(seen.at)}`
  return { parts: [text], text, reported: formatTime(record.at) }
}
