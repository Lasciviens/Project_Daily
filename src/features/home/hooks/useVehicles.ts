import { useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { enturPace } from '../api/enturClient'
import { fetchVehicles } from '../api/vehicleApi'

/**
 * How often the vehicles are asked for while the popup shows them. A vehicle reports every few seconds, but the
 * line says "2 stops away": that changes about once a minute, so twice a minute keeps it true without asking
 * for more than is shown.
 */
export const VEHICLES_INTERVAL_MS = 30_000

/**
 * Where the vehicles of these runs are (`asked`: vehicleRules.runsAsked). One reader per list `drive`s the reads —
 * only while it is on screen in the open popup; every line of the list listens to the same answer and never asks
 * itself. No reads while the app is in the background (the interval's default), none retried, a whole quota
 * window's wait after a 429. The last answer stays while the list changes, so a line doesn't blink.
 */
export function useVehicles(asked: { key: string; runs: { id: string; date: string }[] }, { drive }: { drive: boolean }) {
  return useQuery({
    queryKey: qk.external.vehicles(asked.key),
    queryFn:  ({ signal }) => fetchVehicles(asked.runs, signal),
    enabled:  drive && asked.runs.length > 0,
    staleTime: STALE.live,
    gcTime:   STALE.short,
    refetchInterval: drive ? enturPace(VEHICLES_INTERVAL_MS) : false,
    retry:    false,
    placeholderData: previous => previous,
  })
}
