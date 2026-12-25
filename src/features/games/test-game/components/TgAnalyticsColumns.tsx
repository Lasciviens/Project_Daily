import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { axisTicks, type TgaColumn } from './tgAnalyticsSeries'
import { useChartDrawIn } from '../../../../shared/components/charts/useChartDrawIn'
import { TOOLTIP_BOX } from '../../../../shared/components/charts/chartKit'
import { useChartColors } from '../../../../shared/ui'
import { TgActivityAxisTick } from './TgAnalyticsActivityParts'
import { fmtInt } from './tgAnalyticsFormat'

interface Noun { one: string; many: string }
const say = (n: number, noun: Noun) => `${fmtInt(n)} ${n === 1 ? noun.one : noun.many}`

/** Value first and strong, the column's name second — the reader already knows the series. */
function Tip({ column, noun }: { column?: TgaColumn; noun: Noun }) {
  if (!column) return null
  return (
    <div className={TOOLTIP_BOX}>
      <p className="text-body font-semibold text-fg">{say(column.count, noun)}</p>
      <p className="mt-0.5 text-meta text-fg-muted">{column.full}</p>
    </div>
  )
}

/**
 * One series of columns: 24px at most, 4px rounded data-ends,
 * a hairline grid. Only the tallest column carries its number; the tooltip
 * (hover, or arrow keys once the chart has focus) and a screen-reader table
 * carry every other value.
 */
export function TgAnalyticsColumns({ columns, height, noun, caption, allTicks = false }: {
  columns: TgaColumn[]
  height: number
  noun: Noun
  /** Names the table twin for screen readers. */
  caption: string
  /** Show every tick (used when blank ticks already thin the axis). */
  allTicks?: boolean
}) {
  // The columns draw in once; after that they still ease to a new range's heights.
  const { key: drawKey, attach: drawRef, series: draw } = useChartDrawIn({ morph: true })
  const [plotWidth, setPlotWidth] = useState(0)
  const ticks = useMemo(() => axisTicks(columns, plotWidth - 40, allTicks), [columns, plotWidth, allTicks])
  const c = useChartColors()
  const twoLines = columns.some(col => col.group)
  // Only the tallest column carries its number (the first of equals).
  const data = useMemo(() => {
    let at = -1, max = 0
    columns.forEach((c, i) => { if (c.count > max) { max = c.count; at = i } })
    return columns.map((c, i) => ({ ...c, peak: i === at ? c.count : null }))
  }, [columns])

  return (
    <>
      <div key={drawKey} ref={drawRef} style={{ height }} className="-ml-2 -mr-1">
        <ResponsiveContainer width="100%" height="100%" onResize={w => setPlotWidth(w)}>
          <BarChart data={data} margin={{ top: 20, right: 4, bottom: 0, left: 0 }} barCategoryGap="18%" accessibilityLayer>
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="key" ticks={[...ticks.keys()]} interval={0} tickLine={false}
              tick={(p: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) => <TgActivityAxisTick {...p} label={ticks.get(String(p.payload?.value))} fill={c.axis} />}
              axisLine={{ stroke: c.grid }} tickMargin={6} height={twoLines ? 40 : 26}
            />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: c.axis }} tickLine={false} axisLine={false} width={32} tickCount={4} />
            <Tooltip
              cursor={{ fill: c.grid, opacity: 0.45 }}
              isAnimationActive={false}
              content={p => <Tip noun={noun} column={p.active ? (p.payload?.[0]?.payload as TgaColumn | undefined) : undefined} />}
            />
            <Bar
              dataKey="count" fill={c.series[0]} radius={[4, 4, 0, 0]} maxBarSize={24}
              {...draw}
            >
              <LabelList
                dataKey="peak" position="top" offset={7} fontSize={11} fontWeight={600} fill={c.axis}
                formatter={(v: unknown) => (v == null ? '' : fmtInt(Number(v)))}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* In a clipped box: a table ignores a 1px width, and on a phone this one
          widened the page and pushed the tab bar off screen. */}
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <tbody>
            {columns.map(c => (
              <tr key={c.key}><th scope="row">{c.full}</th><td>{say(c.count, noun)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
