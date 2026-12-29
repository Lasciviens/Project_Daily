import { InfoBubble } from '../../../shared/components/InfoBubble'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { fillDays, rollingMean, type DayValue } from '../healthWindowStats'
import { usualRange, type UsualRange } from '../healthTrendStats'
import { useHealthDaily } from '../hooks/useHealthExport'
import { HealthTrendChart } from './HealthTrendChart'
import { fmtAxisFor } from './healthFormat'
import { num, withUnit } from '../../../shared/utils/number'

// A recovery marker or overnight vital (resting HR, HRV, respiratory rate,
// SpO₂, wrist temperature, walking HR) as a daily trend against YOUR usual
// range — population norms fit Apple's short overnight readings poorly, so the
// band is personal: mean ± 1 SD of the last 60 days by default, or the median
// ± a fixed width (respiratory rate). The chart spans the period picked in the
// range bar; a single day shows that day's reading and its usual range, with
// no chart (one point draws nothing). Reads the page's long window
// (`fetchFrom`), so it shares that download.

interface Props {
  metric: string
  title: string
  unit: string
  color: string
  from: string
  to: string
  /** Start of the page's shared download (covers the 60-day history). */
  fetchFrom?: string
  decimals?: number
  /** Add a dashed moving-average line. */
  rolling?: boolean
  /** Days in that moving average (default 7). */
  rollingDays?: number
  /** Usual-range rule; default mean ± 1 SD. */
  range?: { mode: 'sd'; k: number; minHalfWidth?: number } | { mode: 'median'; halfWidth: number }
  rangeText?: string
  /** A usual range worked out elsewhere — the Heart & vitals reading's, from
   *  the 60 days BEFORE the viewed day or period — so the band and the
   *  reading's table show the same numbers. Without one (too little history
   *  before the period) the band falls back to the last 60 days. */
  usual?: UsualRange | null
  /** Plot the difference from the usual-range centre (wrist temperature). */
  deviation?: boolean
  /** Map raw daily values (e.g. SpO₂ fraction → %); null drops a day. */
  transform?: (v: number) => number | null
  refLines?: { y: number; label: string }[]
  onViewDay?: (date: string) => void
}

export function RecoveryTrend({
  metric, title, unit, color, from, to, fetchFrom, decimals = 0, rolling, rollingDays = 7, range, rangeText, usual: usualOverride, deviation, transform, refLines, onViewDay,
}: Props) {
  const histFrom = shiftDateStr(to, -59)
  const chartFrom = from
  const isDay = from === to
  const readFrom = fetchFrom && fetchFrom < histFrom ? fetchFrom : histFrom
  const { data: raw = [], isLoading } = useHealthDaily(metric, readFrom, to)

  const data: DayValue[] = transform
    ? raw.map(d => ({ date: d.date, value: transform(d.value) })).filter((d): d is DayValue => d.value != null)
    : raw
  const hist = data.filter(d => d.date >= histFrom && d.date <= to).map(d => d.value)
  const usual = usualOverride ?? usualRange(hist, range ?? { mode: 'sd', k: 1 }, 14)
  const shift = deviation && usual ? usual.center : 0
  const dense = fillDays(data.map(d => ({ date: d.date, value: d.value - shift })), chartFrom, to)
  // A moving average only helps a chart longer than two weeks.
  const smooth = rolling && dense.length > 14
  const mean7 = smooth ? rollingMean(dense, rollingDays, 3) : null
  const chart = dense.map((d, i) => ({ label: fmtAxisFor(d.date, dense.length), date: d.date, value: d.value, mean7: mean7?.[i].value ?? null }))
  const band = usual ? { y1: usual.low - shift, y2: usual.high - shift, label: 'your usual range', color } : undefined
  const readings = data.filter(d => d.date >= chartFrom && d.date <= to)
  // That day's reading, or the period's average.
  const value = readings.length ? readings.reduce((a, d) => a + d.value, 0) / readings.length : null
  const fmt = (v: number) => num(v, decimals)
  const sign = (v: number) => {
    const r = Number(v.toFixed(decimals)) // the sign of the number shown: a −0.02 reads "±0.0", never "−0.0"
    return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${fmt(Math.abs(v))}`
  }

  if (isLoading) return <div className="h-[140px] rounded-row skeleton" aria-hidden />
  if (value == null) return null

  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="section-label flex items-center gap-1">
          {title}
          <InfoBubble label={`About ${title}`}>
            The shaded band is your own usual range: {rangeText ?? 'the average of the last 60 days, ± one standard deviation'}
            {usual ? ` (${usual.n} days)` : ''}. A reading outside it is unusual for you, not necessarily a
            problem.{smooth ? ` The dashed line is the ${rollingDays}-day average, which is steadier than single days.` : ''}
            {deviation ? ' Shown as the difference from your usual night, the way Apple shows wrist temperature.' : ''}
          </InfoBubble>
        </p>
        <p className="text-meta text-fg-muted">
          <span className="font-semibold tabular-nums text-fg">{withUnit(deviation && usual ? sign(value - shift) : fmt(value), unit)}</span>
          {isDay ? ' · ' : ' average · '}
          {usual
            ? deviation ? <>usual ± {withUnit(fmt((usual.high - usual.low) / 2), unit)}</> : <>usual {fmt(usual.low)}–{withUnit(fmt(usual.high), unit)}</>
            : 'too few days for a usual range yet'}
        </p>
      </div>
      {!isDay && (
        <HealthTrendChart
          data={chart}
          series={[
            { key: 'value', label: title, color, kind: 'line' },
            ...(smooth ? [{ key: 'mean7', label: `${rollingDays}-day average`, color, kind: 'line' as const, dashed: true }] : []),
          ]}
          unit={unit}
          ariaLabel={`${title} per day with your usual range`}
          height={130}
          band={band}
          refLines={refLines}
          formatValue={deviation ? sign : fmt}
          onViewDay={onViewDay}
        />
      )}
    </div>
  )
}
