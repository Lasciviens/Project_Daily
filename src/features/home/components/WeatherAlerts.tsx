import { Suspense } from 'react'
import { Skeleton } from '../../../shared/ui'
import { ErrorBoundary } from '../../../shared/components/ErrorBoundary'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { rememberedLayout } from '../../../shared/hooks/useLayoutMemory'
import { useWeatherExtras } from '../hooks/useWeatherExtras'

// The warnings' screens load only on a day with a warning (Home's first download stays within its budget).
const Alerts = lazyPart('weather-alerts', () => import('./WeatherAlertBanner').then(m => m.WeatherAlerts))

/**
 * The room a banner takes, as its loading copy: as tall as the banner was the last time on this device (two lines
 * on a phone, one on a wide screen), else one line — so the banner's own code landing a moment after its data moves
 * nothing either.
 */
export function AlertRoom() {
  const last = rememberedLayout('home:weather-alert')
  return (
    <div className="h-11" style={typeof last === 'number' && last > 0 ? { height: `${last}rem` } : undefined}>
      <Skeleton rounded="rounded-card" className="h-full w-full" />
    </div>
  )
}

/**
 * The weather warnings for this position: Home's banner (a tap calls `onOpen`; `onShown` says it is on screen, so its
 * room can be measured), or (`list`) each warning in full for the weather popup. Nothing when there is none. MET's
 * answer is outside data, so it sits in an ErrorBoundary.
 */
export function WeatherAlerts({ list, onOpen, onShown }: { list?: boolean; onOpen?: () => void; onShown?: () => void }) {
  const { alerts } = useWeatherExtras()
  if (!alerts || alerts.length === 0) return null
  return (
    <ErrorBoundary label="Weather warnings" action="weather_alerts">
      <Suspense fallback={<AlertRoom />}><Alerts alerts={alerts} list={list} onOpen={onOpen} onShown={onShown} /></Suspense>
    </ErrorBoundary>
  )
}
