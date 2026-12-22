import { useLayoutEffect } from 'react'
import { AlertTriangle, ChevronRight } from 'lucide-react'
// By its own path, not the shared/ui barrel: the barrel would tie this small file to the whole kit.
import { Truncate } from '../../../shared/ui/Truncate'
import { ALERT_TONE, ALERT_WORD, alertLabel, alertSpan, alertWhen, alertsToShow, type WeatherAlert } from '../api/weatherAlerts'
import { useNow } from '../hooks/useNow'

// Loaded on demand (WeatherAlerts.tsx): most days there is no warning and Home never needs this. It imports nothing
// of the weather screens themselves, so it stays a small file of its own.
// Every text here is MET's, written outside the app: it is drawn as text only, and no link is ever made from it.

interface BannerProps {
  alerts: readonly WeatherAlert[]
  /** A tap on the banner. */
  onOpen?: () => void
  /** The banner is on screen, or its text changed: whoever keeps its room measures it now. */
  onShown?: () => void
}

/** The warnings as Home's banner, or (`list`) each in full for the weather popup. */
export function WeatherAlerts({ list, ...banner }: BannerProps & { list?: boolean }) {
  return list ? <WeatherWarnings alerts={banner.alerts} /> : <WeatherAlertBanner {...banner} />
}

/**
 * Home's banner for a weather warning that holds now or starts within a day: its level (a tone and its word), the
 * warning's own short name and when; a tap opens the weather popup (`onOpen`: WeatherAlertSlot), which lists every
 * warning in full. With several, the most severe is named and the rest are counted. The name is the message, so it is
 * never cut: under 36rem of the banner's own width (a phone) the time goes on a second line under it — the short
 * form, the end that matters now — and a very long name may take a second line of its own; from 36rem it is one line
 * with the whole span.
 */
function WeatherAlertBanner({ alerts, onOpen, onShown }: BannerProps) {
  const now = useNow(true, 60_000)
  const live = alertsToShow(alerts, now)
  const first = live[0]
  const more = live.length - 1
  // This file arrives a moment after the warnings themselves: the slot learns the banner's real height only now.
  useLayoutEffect(() => { onShown?.() }, [onShown, first?.title, more])
  if (!first) return null
  return (
    <button
      type="button" data-tone={ALERT_TONE[first.level]} onClick={onOpen}
      aria-label={`${alertLabel(first)}${more > 0 ? `, and ${more} more` : ''}. Open the details.`}
      className="tone-soft motion-row-in press-feedback flex min-h-[44px] w-full min-w-0 items-center gap-2 rounded-card px-3 py-2 text-left @container"
    >
      <AlertTriangle aria-hidden className="tone-text h-4 w-4 shrink-0" />
      <span className="tone-text shrink-0 text-ui font-semibold">{ALERT_WORD[first.level]}</span>
      <span className="flex min-w-0 flex-1 flex-col @[36rem]:flex-row @[36rem]:items-center @[36rem]:gap-2">
        <span data-alert-name className="min-w-0 flex-1 text-body font-medium text-fg [overflow-wrap:anywhere]">{first.title}</span>
        <span className="text-meta tabular-nums text-fg-2 @[36rem]:hidden">{alertWhen(first, now)}</span>
        <span className="hidden shrink-0 text-meta tabular-nums text-fg-2 @[36rem]:inline">{alertSpan(first)}</span>
      </span>
      {more > 0 && <span className="count-badge shrink-0">+{more}</span>}
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
    </button>
  )
}

/** One paragraph of a warning: MET's text, three lines until More. */
function Part({ label, text }: { label?: string; text: string }) {
  if (!text) return null
  return (
    <Truncate as="p" lines={3} reveal="more" fullText={text} className="mt-1.5 text-body text-fg-2">
      {label && <span className="font-semibold text-fg">{label} </span>}{text}
    </Truncate>
  )
}

/** The weather popup's warnings, each in full: level, name, when and where, then what MET says about it. */
function WeatherWarnings({ alerts }: { alerts: readonly WeatherAlert[] }) {
  const now = useNow(true, 60_000)
  const live = alertsToShow(alerts, now)
  if (live.length === 0) return null
  return (
    <ul aria-label="Weather warnings" className="space-y-2">
      {live.map(a => (
        <li key={a.id} data-tone={ALERT_TONE[a.level]} className="tone-soft min-w-0 rounded-row px-3 py-2.5">
          <p className="tone-text flex items-center gap-1.5 text-meta font-semibold">
            <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" />{ALERT_WORD[a.level]} warning
          </p>
          <p className="mt-0.5 text-ui font-semibold text-fg [overflow-wrap:anywhere]">{a.title}</p>
          <p className="text-meta tabular-nums text-fg-2 [overflow-wrap:anywhere]">{alertSpan(a)}{a.area ? ` · ${a.area}` : ''}</p>
          <Part text={a.description} />
          <Part label="What to do:" text={a.instruction} />
          <Part label="What it can do:" text={a.consequences} />
        </li>
      ))}
    </ul>
  )
}
