import { Droplets, Wind, CloudRain, MapPin } from 'lucide-react'
import { SectionLabel, Skeleton, ToneDot, Truncate } from '../../../shared/ui'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import { MET_CREDIT, weatherIcon, weatherLabel, type WeatherData } from '../api/weatherApi'
import type { AirQuality } from '../api/airQuality'
import { useWeatherExtras } from '../hooks/useWeatherExtras'
import { DataCredit } from './DataCredit'
import { WeatherAlerts } from './WeatherAlerts'

/** MET's air quality index in MET's own words — "Low · Little health risk" — with the pollutant when MET names one. */
export function AirWords({ air }: { air: AirQuality | null }) {
  if (!air) return <Skeleton className="h-3 w-24" />
  return <><ToneDot tone={air.tone} /><Truncate className="min-w-0 font-semibold text-fg">{air.text} · {air.risk}{air.main ? ` · ${air.main}` : ''}</Truncate></>
}

// Weather symbols are content (a forecast glyph), so the emoji from weatherIcon stays.

/** `rain`: the radar's line ("Rain from 14:20"), which stands where the sky is named while rain is near. */
export function WeatherNow({ data, rain }: { data: WeatherData; rain?: string | null }) {
  const c = data.current
  return (
    <div className="flex items-end gap-3">
      <span aria-hidden className="text-5xl leading-none">{weatherIcon(c.symbol)}</span>
      <div className="min-w-0">
        <div className="text-kpi font-bold tabular-nums tracking-tight text-fg">{c.temp}°C</div>
        <Truncate as="div" className="text-body text-fg-muted">{rain ?? weatherLabel(c.symbol)}</Truncate>
      </div>
      <div className="ml-auto shrink-0 space-y-1 text-right text-meta tabular-nums text-fg-muted">
        <div className="flex items-center justify-end gap-1"><Wind aria-hidden className="h-3.5 w-3.5" />{c.windSpeed} m/s {c.windDirection}</div>
        <div className="flex items-center justify-end gap-1"><Droplets aria-hidden className="h-3.5 w-3.5" />{c.humidity}%</div>
        {c.precip1h > 0 && <div className="flex items-center justify-end gap-1 text-info"><CloudRain aria-hidden className="h-3.5 w-3.5" />{c.precip1h.toFixed(1)} mm</div>}
      </div>
    </div>
  )
}

export function WeatherHours({ data }: { data: WeatherData }) {
  return (
    <div>
      <SectionLabel className="mb-1.5">Next hours</SectionLabel>
      <PagedStrip noun="hours" className="-mx-1 flex gap-1 px-1 pb-1">
        {data.hours.slice(0, 12).map(h => (
          <div key={h.time} className="flex min-w-[44px] flex-col items-center gap-0.5 rounded-control py-1">
            <span className="text-micro tabular-nums text-fg-muted">{h.time}</span>
            <span aria-hidden className="text-lg">{weatherIcon(h.symbol)}</span>
            <span className="text-meta font-medium tabular-nums text-fg-2">{h.temp}°</span>
            {h.precip > 0 && <span className="text-micro tabular-nums text-info">{h.precip.toFixed(1)}</span>}
          </div>
        ))}
      </PagedStrip>
    </div>
  )
}

export function WeatherDays({ data }: { data: WeatherData }) {
  if (data.daily.length === 0) return null
  return (
    <div>
      <SectionLabel className="mb-1.5">Next days</SectionLabel>
      <div className="grid grid-cols-5 gap-1.5">
        {data.daily.map(d => (
          <div key={d.date} className="flex flex-col items-center gap-0.5 rounded-control bg-surface-2 px-1 py-2">
            <span className="text-micro font-medium text-fg-muted">{d.label}</span>
            <span aria-hidden className="text-xl">{weatherIcon(d.symbol)}</span>
            <span className="text-meta font-semibold tabular-nums text-fg">{d.max}°</span>
            <span className="text-micro tabular-nums text-fg-muted">{d.min}°</span>
            {d.precip > 0 && <span className="text-micro tabular-nums text-info">{d.precip.toFixed(1)} mm</span>}
          </div>
        ))}
      </div>
    </div>
  )
}

/** `airPlace`: the air quality line has its place (it showed last time, or it is here now); `air` fills it. */
export function WeatherExtras({ data, air, airPlace }: { data: WeatherData; air?: AirQuality | null; airPlace?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="flex items-center justify-between rounded-control bg-surface-2 px-2.5 py-1.5 text-meta text-fg-muted">
        <span>Pressure</span><span className="font-semibold tabular-nums text-fg">{data.current.pressure} hPa</span>
      </div>
      <div className="flex items-center justify-between rounded-control bg-surface-2 px-2.5 py-1.5 text-meta text-fg-muted">
        <span>Cloud cover</span><span className="font-semibold tabular-nums text-fg">{data.current.cloudCover}%</span>
      </div>
      {airPlace && (
        <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 rounded-control bg-surface-2 px-2.5 py-1.5 text-meta text-fg-muted">
          <span className="shrink-0">Air quality</span>
          <span className="flex min-w-0 items-center gap-1.5"><AirWords air={air ?? null} /></span>
        </div>
      )}
    </div>
  )
}

export function FallbackLocationNote() {
  return (
    <p className="flex items-center gap-1 text-meta text-fg-muted">
      <MapPin aria-hidden className="h-3.5 w-3.5 shrink-0" />
      Showing Oslo — allow location access for your local forecast.
    </p>
  )
}

/**
 * Everything the forecast has: used by the widget body and the phone popup. MET's smaller products join it where they
 * have something to say (useWeatherExtras): a weather warning first, the radar's rain line under the temperature, the
 * air quality line under pressure and cloud cover. One component, two modes: `widget` hides the warnings' list — on a
 * monitor it stood a second time under Home's banner and pushed the forecast far down; the banner opens the popup,
 * which lists every warning in full. When MET marks a product version as retiring (status 203; its terms ask that
 * this is "logged and/or shown as a warning"), one quiet line above the credit says so.
 */
export function WeatherDetails({ data, fallbackLocation, mode = 'popup' }: { data: WeatherData; fallbackLocation?: boolean; mode?: 'popup' | 'widget' }) {
  const { rain, air, airPlace, retiring } = useWeatherExtras()
  return (
    <div className="space-y-4">
      {fallbackLocation && <FallbackLocationNote />}
      {/* The widget (always on screen, on a monitor) leaves the warnings to Home's banner, which opens the popup. */}
      {mode === 'popup' && <WeatherAlerts list />}
      <WeatherNow data={data} rain={rain} />
      <WeatherExtras data={data} air={air} airPlace={airPlace} />
      <WeatherHours data={data} />
      <WeatherDays data={data} />
      <div className="space-y-1">
        {(retiring || data.retiring) && <p data-met-retiring className="text-micro text-fg-muted">MET is retiring this data version</p>}
        <DataCredit credit={MET_CREDIT} />
      </div>
    </div>
  )
}
