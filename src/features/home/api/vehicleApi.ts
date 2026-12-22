// Entur's Vehicle Positions (GraphQL, open, no key): where the vehicles of a few runs are now.
// Docs: docs/integrations/entur.md → Vehicle Positions. Loaded with the transit popup, never with Home.
import { ENTUR_CLIENT, EnturBusy } from './enturClient'
import { parseVehicles, VEHICLES_QUERY, type Vehicle } from './vehicleRules'

const VEHICLES = 'https://api.entur.io/realtime/v2/vehicles/graphql'

export interface VehiclesRead {
  /** When the answer was read (ms): what is shown expires by it (vehicleRules.READ_MAX_AGE_MS). */
  readAt: number
  byRun:  Record<string, Vehicle>
}

/**
 * One request for every run on screen. It carries the runs' public ids and the app's client name — nothing of the
 * account, no position. Entur's own error texts are never passed on.
 */
export async function fetchVehicles(runs: readonly { id: string; date: string }[], signal?: AbortSignal): Promise<VehiclesRead> {
  const res = await fetch(VEHICLES, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', 'ET-Client-Name': ENTUR_CLIENT },
    body:    JSON.stringify({ query: VEHICLES_QUERY, variables: { runs } }),
    signal,
  })
  if (res.status === 429) throw new EnturBusy()
  if (!res.ok) throw new Error(`EnTur vehicles ${res.status}`)
  const json = await res.json() as { errors?: unknown } | null
  if (Array.isArray(json?.errors) && json.errors.length > 0) throw new Error('EnTur vehicles: the question was refused')
  return { readAt: Date.now(), byRun: parseVehicles(json) }
}
