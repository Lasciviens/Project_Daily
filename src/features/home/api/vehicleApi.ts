// Entur's Vehicle Positions (GraphQL, open, no key): where the vehicles of a few runs are now.
// Docs: docs/integrations/entur.md → Vehicle Positions. Loaded with the transit popup, never with Home.
import { fetchWithin, jsonOf } from '../../../shared/net/fetchWithin'
import { ENTUR_CLIENT, EnturBusy, enturBusy, enturGate } from './enturClient'
import { parseRecords, parseVehicles, recordRunsAsked, RECORDS_QUERY, VEHICLES_QUERY, type StopRecord, type Vehicle } from './vehicleRules'

const VEHICLES = 'https://api.entur.io/realtime/v2/vehicles/graphql'

export interface VehiclesRead {
  /** When the answer was read (ms): what is shown expires by it (vehicleRules.READ_MAX_AGE_MS). */
  readAt:  number
  byRun:   Record<string, Vehicle>
  /** Recorded stops of runs that had no live vehicle (the second source). */
  records: Record<string, StopRecord>
}

type Run = { id: string; date: string }

/** One question to the service. It carries the runs' public ids and the app's client name — nothing of the account, no position. */
async function ask(query: string, runs: readonly Run[], signal?: AbortSignal): Promise<unknown> {
  enturGate('vehicles')
  const res = await fetchWithin(15_000, 'Entur', VEHICLES, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', 'ET-Client-Name': ENTUR_CLIENT },
    body:    JSON.stringify({ query, variables: { runs } }),
    signal,
  })
  if (res.status === 429) throw enturBusy('vehicles')
  if (!res.ok) throw new Error(`EnTur vehicles ${res.status}`)
  const json = await jsonOf('Entur', res) as { errors?: unknown } | null
  // Entur's own error texts are never passed on.
  if (Array.isArray(json?.errors) && json.errors.length > 0) throw new Error('EnTur vehicles: the question was refused')
  return json
}

/**
 * One refresh: the vehicles of every run on screen, then — only for runs without one (every Ruter run), the soonest
 * few — their recorded stops. The second answer is an extra: if it fails the vehicles still count; only a 429 stops
 * the refresh, so the reads wait.
 */
export async function fetchVehicles(runs: readonly Run[], signal?: AbortSignal): Promise<VehiclesRead> {
  const byRun = parseVehicles(await ask(VEHICLES_QUERY, runs, signal))
  const without = recordRunsAsked(runs, byRun)
  let records: Record<string, StopRecord> = {}
  if (without.length > 0) {
    try { records = parseRecords(await ask(RECORDS_QUERY, without, signal)) } catch (error) { if (error instanceof EnturBusy) throw error }
  }
  return { readAt: Date.now(), byRun, records }
}
