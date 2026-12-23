import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import {
  fetchDepartures, fetchNearestStops, fetchStopDirections, fetchStopPosition, fetchTrips, searchStops,
  type TransitPlace,
} from '../api/ruterApi'
import { enturPace, enturRetry } from '../api/enturClient'
import { searchFocus } from '../api/enturGeocoder'
import { useGeolocation } from './useGeolocation'
import { useTravelProfile, WALK_SPEED_MPS } from './useTravelProfile'

/** 24 departures (not the default 12): quay scoping filters client-side from this one pool. */
export const DEPARTURE_POOL = 24
export const DEPARTURES_INTERVAL_MS = 60_000

/** Live board for one stop. `live` = refetch every minute while shown. */
export function useDepartures(stopId: string | null | undefined, { enabled = true, live = true }: { enabled?: boolean; live?: boolean } = {}) {
  return useQuery({
    queryKey: qk.external.departures(stopId ?? ''),
    queryFn:  () => fetchDepartures(stopId!, DEPARTURE_POOL),
    staleTime: STALE.short,
    // After a 429 the board waits a whole quota window, and no read is retried (Entur's rule: enturClient.EnturBusy).
    refetchInterval: enabled && live ? enturPace(DEPARTURES_INTERVAL_MS) : false,
    retry:    enturRetry,
    enabled:  enabled && !!stopId && stopId.startsWith('NSR:'),
  })
}

/**
 * Real stops around the user's actual position. Never suggested off the Oslo
 * fallback — that would point someone elsewhere at the wrong city.
 */
export function useNearbyStops({ enabled = true }: { enabled?: boolean } = {}) {
  const { data: geo } = useGeolocation()
  return useQuery({
    queryKey: qk.external.nearbyStops(geo?.lat ?? 0, geo?.lon ?? 0),
    queryFn:  () => fetchNearestStops(geo!.lat, geo!.lon),
    enabled:  enabled && geo?.source === 'gps',
    staleTime: STALE.default,
    retry:    false,
  })
}

/**
 * Stops and places by name. When this session already has the phone's own position (Near me / Use my location, or a
 * phone that allows it), places near it rank first: the position goes to Entur as its ranking hint, cut to about a
 * kilometre (`searchFocus`). It is read from the cache — a search never asks the phone and never uses a fallback place.
 * `near: false` is for a lookup the app makes by itself (a saved stop's map pin, by the stop's name): no hint — where
 * the phone is says nothing about where a saved stop is, and with it a far stop with a common name could miss the
 * 15 results.
 */
export function useStopSearch(query: string, { near = true }: { near?: boolean } = {}) {
  const here = useQueryClient().getQueryData<{ lat?: unknown; lon?: unknown } | null>(qk.external.geolocation())
  const focus = near ? searchFocus(here) : undefined
  return useQuery({
    queryKey: qk.external.stopSearch(query, focus ? `${focus.lat},${focus.lon}` : ''),
    queryFn:  () => searchStops(query, focus),
    enabled:  query.length >= 2,
    staleTime: STALE.default,
    retry:    false,
  })
}

export function useStopDirections(stopId: string | null) {
  return useQuery({
    queryKey: qk.external.stopDirections(stopId ?? ''),
    queryFn:  () => fetchStopDirections(stopId!),
    enabled:  !!stopId,
    staleTime: STALE.long,
    retry:    false,
  })
}

/** Where a saved stop is (the work log's "within 300 m of Work"); only an NSR stop is asked — an address favourite has its own. */
export function useStopPosition(stopId: string | null | undefined, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.external.stopPosition(stopId ?? ''),
    queryFn:  () => fetchStopPosition(stopId!),
    enabled:  enabled && !!stopId && stopId.startsWith('NSR:'),
    staleTime: STALE.long,
    retry:    false,
  })
}

const placeKey = (p: TransitPlace | null | undefined) =>
  !p ? '' : p.kind === 'stop' ? p.id : `${p.lat},${p.lon}`

interface TripSearch {
  from: TransitPlace
  to: TransitPlace
  via?: TransitPlace | null
  dateTime?: string
  arriveBy?: boolean
  /** Bumped by the caller to force a fresh search for the same places. */
  version: number
}

/** How many trips to ask Entur for: enough that Routes has a few on the best route
 *  and a few on other lines or stops (two columns); Home's card shows the first 3. */
const TRIP_COUNT = 8

/** Trip plans with the saved travel profile applied. Results never go stale by themselves — refresh is explicit. */
export function useTrips(search: TripSearch | null, { enabled = true }: { enabled?: boolean } = {}) {
  const { profile } = useTravelProfile()
  const parts = search
    ? [placeKey(search.from), placeKey(search.to), search.arriveBy, search.dateTime ?? 'now', search.version, profile]
    : []
  const via = search?.via ?? null
  return useQuery({
    queryKey: via ? qk.external.tripVia([placeKey(search!.from), placeKey(via), placeKey(search!.to), search!.version, profile]) : qk.external.trip(parts),
    queryFn:  () => fetchTrips(search!.from, search!.to, TRIP_COUNT, search!.dateTime, search!.arriveBy ?? false, {
      walkSpeed:            WALK_SPEED_MPS[profile.walkPace],
      maximumTransfers:     profile.maximumTransfers,
      wheelchairAccessible: profile.wheelchairAccessible,
    }, via ? [via] : undefined),
    staleTime: STALE.never,
    retry:    enturRetry,
    enabled:  enabled && !!search,
  })
}
