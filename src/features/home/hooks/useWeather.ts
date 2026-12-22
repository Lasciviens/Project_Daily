import { useQuery } from '@tanstack/react-query'
import { qk } from '../../../shared/query'
import { weatherCoord, weatherReader, weatherWaitMs } from '../api/weatherApi'
import { useGeolocation } from './useGeolocation'

// One reader for the whole app, so every screen shares a position's last answer and its wait.
const readWeather = weatherReader()

/** The timer runs a little longer than the wait, so a tick never lands just inside it and is skipped. */
const TICK_MARGIN_MS = 15_000

/**
 * The ONE weather read. Keyed by the real (or Oslo-fallback) coordinates from
 * useGeolocation, rounded by weatherCoord, so the Home hero and the Weather widget share one request and
 * always show the same temperature.
 *
 * MET's terms (revised 05.11.2026) set how often the same position may be asked: every 30 minutes in the Nordic
 * region, every 3 hours elsewhere (`weatherWaitMs`). So an answer stays fresh for that long, the app reads again
 * when it comes back to the front or while it stays open only once the wait is over, and inside the wait every
 * read — Refresh too — gets the last answer back without a request (`weatherReader`). `refetchInterval` may ask for a
 * slower timer, never a faster one.
 */
export function useWeather({ enabled = true, refetchInterval = false }: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const { data: geo } = useGeolocation()
  const lat = weatherCoord(geo?.lat ?? 0)
  const lon = weatherCoord(geo?.lon ?? 0)
  const wait = weatherWaitMs(lat, lon)
  const query = useQuery({
    queryKey: qk.external.weather(lat, lon),
    queryFn:  () => readWeather(lat, lon),
    staleTime: wait,
    // An open app (the installed PWA stays open for days) reads again when it comes back to the front and on a
    // timer while visible, so the brief and the tiles never show a morning forecast at night; both wait out
    // MET's minimum first.
    refetchOnWindowFocus: true,
    refetchInterval: Math.max(refetchInterval || 0, wait + TICK_MARGIN_MS),
    enabled: enabled && !!geo,
  })
  // Waiting for the location is loading too: a disabled query isn't, so the tile drew its empty "—" screen,
  // then a skeleton, then the forecast — each a different height (a layout shift).
  return { ...query, isLoading: query.isLoading || (enabled && !geo), geo }
}
