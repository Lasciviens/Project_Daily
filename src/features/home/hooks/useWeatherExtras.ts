import { useCallback, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { qk } from '../../../shared/query'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { whenSettled } from '../../../shared/utils/whenIdle'
import { logError } from '../../../shared/utils/logError'
import { inNordicBox, weatherCoord } from '../api/weatherApi'
import { onForgetWeather } from '../api/weatherMemory'
import type { WeatherExtras } from '../api/metExtras'
import { useGeolocation } from './useGeolocation'

// One gate for every screen that shows the extras: it opens once Home has drawn with its own data (whenSettled),
// and closes again when the last of them leaves, so the next visit to Home waits the same way.
let drawn = false
let stopWaiting: (() => void) | null = null
const screens = new Set<() => void>()

function watchDrawn(qc: QueryClient, onChange: () => void): () => void {
  screens.add(onChange)
  if (!drawn && !stopWaiting) stopWaiting = whenSettled(qc, () => { drawn = true; stopWaiting = null; for (const tell of screens) tell() })
  return () => {
    screens.delete(onChange)
    if (screens.size > 0) return
    stopWaiting?.()
    stopWaiting = null
    drawn = false
  }
}

// Sign-out empties the three products' memories with the forecast's (they hold where the phone was) — once their
// code has been loaded; before that there is nothing to forget.
let forgetExtras: (() => void) | undefined
onForgetWeather(() => forgetExtras?.())

/**
 * Loads the products' code (a chunk of its own) and reads them. Never throws: a lost chunk is "nothing to show". The
 * app's error log goes along for one thing only: a product MET marks as retiring (status 203) gets one line there,
 * with the product's name and never a position (api/metNotice.ts).
 */
function readExtras(lat: number, lon: number): Promise<WeatherExtras | null> {
  return import('../api/metExtras').then(m => {
    forgetExtras = m.forgetWeatherExtras
    return m.readWeatherExtras(lat, lon, logError)
  }).catch(() => null)
}

/** The nowcast is new every 5 minutes: that is how often the three products are looked at (each has its own wait). */
const TICK_MS = 5 * 60_000

/**
 * MET's three smaller products for where the phone is (or the Home place, or Oslo): rain soon, weather warnings and
 * air quality — the ONE read every screen shares (`docs/features/home.md` → Weather). Home never waits for it:
 * - nothing is asked, and its code is not even loaded, before Home has drawn with its own data;
 * - only inside the Nordic box (`inNordicBox`): none of the three covers anything else, and Nowcast's refusal there
 *   cannot be read from a browser;
 * - while a screen that uses it is mounted and the app is in front; each product keeps its own wait
 *   (`metReader` in api/metExtras.ts), so a tick, a pull to refresh or coming back to the app never asks MET sooner.
 * The answer is never an error (a product that fails is simply absent) and never goes to the device (`weather` root).
 */
export function useWeatherExtras() {
  const qc = useQueryClient()
  const ready = useSyncExternalStore(useCallback((onChange: () => void) => watchDrawn(qc, onChange), [qc]), () => drawn)
  const { data: geo } = useGeolocation()
  const lat = weatherCoord(geo?.lat ?? 0)
  const lon = weatherCoord(geo?.lon ?? 0)
  const covered = !!geo && inNordicBox(lat, lon)
  const { data } = useQuery({
    queryKey: qk.external.weatherExtras(lat, lon),
    // Never an error: a lost chunk or a broken answer is "nothing to show", and nothing here is worth a log line
    // with a position beside it.
    queryFn: () => readExtras(lat, lon),
    // Read on every render: a rain line whose time has passed is dropped, also before the next answer is in.
    select: extras => extras && { ...extras, rain: extras.rain && Date.now() < extras.rain.until ? extras.rain.line : null },
    enabled: ready && covered,
    staleTime: TICK_MS,
    refetchInterval: TICK_MS + 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  })
  const air = data?.air ?? null
  const pending = !geo || (covered && data === undefined)
  // The read came back with nothing at all (its code could not be loaded): not an answer to plan the next visit by.
  const failed = data === null
  // The air line shows only for a position in Norway: a screen keeps its place when it showed the last time this
  // device had an answer (THEME §5), so on the next visit nothing moves when it lands.
  const airPlace = useRememberedFlag('weather:air', !!air, !pending && !failed)
  return {
    /** "Rain from 14:20" — null when dry, unknown, or the time it names has passed. */
    rain: data?.rain ?? null,
    /** The warnings to show; undefined while unknown (not read yet, or the read failed). */
    alerts: data?.alerts ?? undefined,
    air,
    /** The air quality line has its place on a screen: it is here, or it was the last time. */
    airPlace,
    /** Still to come: the position is not known yet, or it is covered and the first answer is not in. */
    pending,
    /** MET has marked a product version the app reads as retiring (status 203): the weather details say so. */
    retiring: data?.retiring ?? false,
  }
}
