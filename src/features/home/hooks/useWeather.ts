import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { qk } from '../../../shared/query'
import { formatTime } from '../../../shared/utils/dateFormat'
import { logError } from '../../../shared/utils/logError'
import { weatherCoord, weatherReader, weatherWaitMs, type WeatherData } from '../api/weatherApi'
import { onForgetWeather } from '../api/weatherMemory'
import { useGeolocation } from './useGeolocation'

// One reader for the whole app, so every screen shares a position's last answer and its wait. Its memory holds where
// the phone was: signing out empties it (security/accountState.ts, through weatherMemory).
const readWeather = weatherReader()
onForgetWeather(readWeather.forget)

/** The timer runs a little longer than the wait, so a tick never lands just inside it and is skipped. */
const TICK_MARGIN_MS = 15_000

/**
 * MET's 203 — this version of the forecast is being retired; its terms: "this should be logged and/or shown as a
 * warning". The answer is used as ever. The notice's code loads only then and writes one line to the app's error log —
 * the product's name, never the position — once a page and at most once a day on a device (api/metNotice.ts); the
 * weather details show their quiet line from `retiring`.
 */
function knownRetiring(answer: WeatherData): WeatherData {
  if (answer.retiring) void import('../api/metNotice').then(m => { m.noteMetRetiring('locationforecast/2.0'); m.logMetRetiring(logError) }, () => undefined)
  return answer
}

/**
 * The ONE weather read. Keyed by the real (or Oslo-fallback) coordinates from
 * useGeolocation, rounded by weatherCoord, so the Home hero and the Weather widget share one request and
 * always show the same temperature.
 *
 * MET's terms (revised 05.11.2026) set how often the same position may be asked: every 30 minutes in the Nordic
 * region, every 3 hours elsewhere (`weatherWaitMs`). So an answer stays fresh for that long, the app reads again
 * when it comes back to the front or while it stays open only once the wait is over, and inside the wait every
 * read gets the last answer back without a request (`weatherReader`). `refetchInterval` may ask for a slower timer,
 * never a faster one.
 *
 * `refresh` is the Refresh a person taps. Inside the wait nothing may be asked, so it says so instead of spinning and
 * changing nothing: "Forecast is current · checked HH:MM" (when the forecast on screen was read). After the wait it
 * reads again, as `refetch` does.
 */
export function useWeather({ enabled = true, refetchInterval = false }: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const { data: geo } = useGeolocation()
  const lat = weatherCoord(geo?.lat ?? 0)
  const lon = weatherCoord(geo?.lon ?? 0)
  const wait = weatherWaitMs(lat, lon)
  const query = useQuery({
    queryKey: qk.external.weather(lat, lon),
    queryFn:  () => readWeather(lat, lon).then(knownRetiring),
    staleTime: wait,
    // An open app (the installed PWA stays open for days) reads again when it comes back to the front and on a
    // timer while visible, so the brief and the tiles never show a morning forecast at night; both wait out
    // MET's minimum first.
    refetchOnWindowFocus: true,
    refetchInterval: Math.max(refetchInterval || 0, wait + TICK_MARGIN_MS),
    enabled: enabled && !!geo,
  })
  const { refetch } = query
  const refresh = useCallback(() => {
    const current = readWeather.kept(lat, lon)
    if (current) toast.info(`Forecast is current · checked ${formatTime(current.fetchedAt)}`)
    else void refetch()
  }, [lat, lon, refetch])
  // Waiting for the location is loading too: a disabled query isn't, so the tile drew its empty "—" screen,
  // then a skeleton, then the forecast — each a different height (a layout shift).
  return { ...query, isLoading: query.isLoading || (enabled && !geo), geo, refresh }
}
