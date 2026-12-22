// Weather warnings — MET's MetAlerts answer for one position, as the few fields Home shows. Pure: no request, no
// clock of its own (scripts/verify-weather-extras.cjs runs it). Fields and their shapes: docs/integrations/met.md →
// MetAlerts. Every text here was written outside the app: it is cut to a length and only ever drawn as text.

import { formatDateTime, formatTime, toLocalDate } from '../../../shared/utils/dateFormat'
import type { Tone } from '../../../shared/ui/Tone'

export type AlertLevel = 'yellow' | 'orange' | 'red'

export interface WeatherAlert {
  /** A key for the list, one of a kind: MET's own id when it looks like one and was not used yet, else the alert's place in the answer. */
  id: string
  level: AlertLevel
  /** The warning's own short name ("Blowing snow"). */
  title: string
  /** When it holds (ms since 1970). */
  start: number
  end: number
  area: string
  description: string
  consequences: string
  instruction: string
}

/**
 * MET names its levels by colour, so each takes the tone nearest that colour (THEME §2.4; never the accent): the gold
 * tone for yellow, amber for orange, red for red. The level's word is always written beside it.
 */
export const ALERT_TONE: Record<AlertLevel, Tone> = { yellow: 'star', orange: 'warn', red: 'danger' }
export const ALERT_WORD: Record<AlertLevel, string> = { yellow: 'Yellow', orange: 'Orange', red: 'Red' }
const RANK: Record<AlertLevel, number> = { red: 0, orange: 1, yellow: 2 }

/** A warning shows from this long before it starts ("now or in the coming hours"). */
export const ALERT_AHEAD_MS = 24 * 60 * 60_000
/** How many warnings of one answer are read. */
const MAX_ALERTS = 10

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Outside text as one clean line or paragraph: a string only, control characters out, spaces folded, cut at `max` —
 * never through the middle of an emoji (a cut that ends on the first half of a surrogate pair drops that half).
 */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const text = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`
}

function levelOf(p: Record<string, unknown>): AlertLevel | null {
  // `riskMatrixColor` is "Yellow" / "Orange" / "Red" ("Green" is no warning); `awareness_level` is "2; yellow; Moderate".
  const second = typeof p.awareness_level === 'string' ? p.awareness_level.split(';')[1] : undefined
  for (const raw of [p.riskMatrixColor, second]) {
    const word = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
    if (word === 'yellow' || word === 'orange' || word === 'red') return word
  }
  return null
}

/**
 * The warnings of one MetAlerts answer (a GeoJSON FeatureCollection), in the answer's order. Left out: anything that
 * is not a real yellow, orange or red warning with a time span — a test (`status` other than "Actual"), an unknown
 * level, no `when.interval`. Another shape gives an empty list.
 */
export function parseAlerts(json: unknown): WeatherAlert[] {
  const features = isRecord(json) && Array.isArray(json.features) ? json.features : []
  const out: WeatherAlert[] = []
  // The id is the list's key, so it must be one of a kind: an id MET (or anyone) sent twice gets its place instead.
  const used = new Set<string>()
  features.slice(0, 50).forEach((feature, i) => {
    if (out.length >= MAX_ALERTS || !isRecord(feature) || !isRecord(feature.properties)) return
    const p = feature.properties
    if (p.status !== 'Actual') return
    const level = levelOf(p)
    const interval = isRecord(feature.when) && Array.isArray(feature.when.interval) ? feature.when.interval : []
    const start = typeof interval[0] === 'string' ? Date.parse(interval[0]) : NaN
    const end = typeof interval[1] === 'string' ? Date.parse(interval[1]) : NaN
    if (!level || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return
    // `title` is the long headline ("Blowing snow, yellow level, Rogaland, 2026-…"): only its first part stands in.
    const title = cleanText(p.eventAwarenessName, 80) || cleanText(typeof p.title === 'string' ? p.title.split(',')[0] : '', 80) || 'Weather warning'
    const own = typeof p.id === 'string' && /^[\w.:-]{1,120}$/.test(p.id) && !used.has(p.id) ? p.id : `alert-${i}`
    const id = used.has(own) ? `alert-${i}-${out.length}` : own
    used.add(id)
    out.push({
      id, level, title, start, end,
      area: cleanText(p.area, 80),
      description: cleanText(p.description, 600),
      consequences: cleanText(p.consequences, 600),
      instruction: cleanText(p.instruction, 600),
    })
  })
  return out
}

/** The warnings to show at `now`: holding now or starting within a day; the most severe first, then the earliest. */
export function alertsToShow(alerts: readonly WeatherAlert[], now: number): WeatherAlert[] {
  return alerts
    .filter(a => a.end > now && a.start - now < ALERT_AHEAD_MS)
    .sort((a, b) => RANK[a.level] - RANK[b.level] || a.start - b.start)
}

const sameDay = (a: number, b: number) => toLocalDate(a)?.toDateString() === toLocalDate(b)?.toDateString()
/** A moment as the banner says it: the time alone when it is today, else the date too. */
const moment = (t: number, now: number) => (sameDay(t, now) ? formatTime(t) : formatDateTime(t))

/** The whole span: "22.12.2026 14:00 – 23.12.2026 06:00", the date once when it starts and ends on one day. */
export function alertSpan(a: Pick<WeatherAlert, 'start' | 'end'>): string {
  return `${formatDateTime(a.start)} – ${sameDay(a.start, a.end) ? formatTime(a.end) : formatDateTime(a.end)}`
}

/**
 * The span as short as a phone's one line allows: "14:00 – 18:00" when it starts and ends today; else the end that
 * matters now — "until 23.12.2026 06:00" while it holds, "from 18:00" / "from 23.12.2026 02:00" before it starts.
 */
export function alertWhen(a: Pick<WeatherAlert, 'start' | 'end'>, now: number): string {
  if (sameDay(a.start, now) && sameDay(a.end, now)) return `${formatTime(a.start)} – ${formatTime(a.end)}`
  return a.start <= now ? `until ${moment(a.end, now)}` : `from ${moment(a.start, now)}`
}

/** What a screen reader hears for the banner. */
export function alertLabel(a: WeatherAlert): string {
  return `${ALERT_WORD[a.level]} weather warning: ${a.title}, ${alertSpan(a)}`
}
