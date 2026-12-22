import { AlertTriangle, ChevronRight } from 'lucide-react'
// By its own path, not the shared/ui barrel: the barrel would tie this small file to the whole kit.
import { Truncate } from '../../../shared/ui/Truncate'
import { ALERT_TONE, ALERT_WORD, alertLabel, alertSpan, alertWhen, alertsToShow, type WeatherAlert } from '../api/weatherAlerts'
import { useNow } from '../hooks/useNow'

// Loaded on demand (WeatherAlerts.tsx): most days there is no warning and Home never needs this. It imports nothing
// of the weather screens themselves, so it stays a small file of its own.
// Every text here is MET's, written outside the app: it is drawn as text only, and no link is ever made from it.

/** The warnings as Home's banner (a tap calls `onOpen`), or (`list`) each in full for the weather popup and widget. */
export function WeatherAlerts({ alerts, list, onOpen }: { alerts: readonly WeatherAlert[]; list?: boolean; onOpen?: () => void }) {
  return list ? <WeatherWarnings alerts={alerts} /> : <WeatherAlertBanner alerts={alerts} onOpen={onOpen} />
}

/**
 * Home's banner for a weather warning that holds now or starts within a day: its level (a tone and its word), the
 * warning's own short name and when — one line; a tap opens the weather popup (`onOpen`: WeatherAlertSlot), which
 * lists every warning in full. With several, the most severe is named and the rest are counted.
 */
function WeatherAlertBanner({ alerts, onOpen }: { alerts: readonly WeatherAlert[]; onOpen?: () => void }) {
  const now = useNow(true, 60_000)
  const live = alertsToShow(alerts, now)
  const first = live[0]
  if (!first) return null
  const more = live.length - 1
  return (
    <button
      type="button" data-tone={ALERT_TONE[first.level]} onClick={onOpen}
      aria-label={`${alertLabel(first)}${more > 0 ? `, and ${more} more` : ''}. Open the details.`}
      className="tone-soft motion-row-in press-feedback flex min-h-[44px] w-full min-w-0 items-center gap-2 rounded-card px-3 py-2 text-left @container"
    >
      <AlertTriangle aria-hidden className="tone-text h-4 w-4 shrink-0" />
      <span className="tone-text shrink-0 text-ui font-semibold">{ALERT_WORD[first.level]}</span>
      <Truncate className="min-w-0 flex-1 text-body font-medium text-fg">{first.title}</Truncate>
      {/* A phone's line has room for the end that matters now; a wider banner says the whole span. */}
      <span className="shrink-0 text-meta tabular-nums text-fg-2 @[36rem]:hidden">{alertWhen(first, now)}</span>
      <span className="hidden shrink-0 text-meta tabular-nums text-fg-2 @[36rem]:inline">{alertSpan(first)}</span>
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
