import { Suspense } from 'react'
import { Skeleton } from '../../../shared/ui'
import { ErrorBoundary } from '../../../shared/components/ErrorBoundary'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { useWeatherExtras } from '../hooks/useWeatherExtras'

// The warnings' screens load only on a day with a warning (Home's first download stays within its budget).
const Alerts = lazyPart('weather-alerts', () => import('./WeatherAlertBanner').then(m => m.WeatherAlerts))

/** The room a banner takes: its loading copy. */
export function AlertRoom() {
  return <Skeleton rounded="rounded-card" className="h-11 w-full" />
}

/**
 * The weather warnings for this position: Home's one-line banner (a tap calls `onOpen`), or (`list`) each warning in
 * full for the weather popup and widget. Nothing when there is none. MET's answer is outside data, so it sits in an
 * ErrorBoundary.
 */
export function WeatherAlerts({ list, onOpen }: { list?: boolean; onOpen?: () => void }) {
  const { alerts } = useWeatherExtras()
  if (!alerts || alerts.length === 0) return null
  return (
    <ErrorBoundary label="Weather warnings" action="weather_alerts">
      <Suspense fallback={<AlertRoom />}><Alerts alerts={alerts} list={list} onOpen={onOpen} /></Suspense>
    </ErrorBoundary>
  )
}
