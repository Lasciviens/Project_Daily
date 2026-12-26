import { StatTile } from '../../../shared/ui'
import type { BodyCompositionReport } from '../api/bodyCompositionApi'
import { BODY_COMP_FIELDS, deltaFor, type BodyCompFieldKey, type BodyCompFieldMeta } from '../bodyCompositionAggregate'
import { withUnit } from '../../../shared/utils/number'

// One tile per report field — "all the data" from the latest scan at a glance.
function StatCard({
  fieldKey, value, delta,
}: {
  fieldKey: BodyCompFieldKey
  value: number
  delta: ReturnType<typeof deltaFor>
}) {
  const meta = BODY_COMP_FIELDS.find(f => f.key === fieldKey)!
  const arrow = !delta || Math.abs(delta.delta) < 0.05 ? '·' : delta.delta > 0 ? '▲' : '▼'
  const moved = delta != null && Math.abs(delta.delta) >= 0.05
  return (
    <StatTile
      inset label={meta.label} value={value.toFixed(meta.decimals)} unit={meta.unit}
      change={moved && (
        <span className="text-meta font-semibold tabular-nums text-fg-2">
          {arrow} {delta.delta > 0 ? '+' : ''}{withUnit(delta.delta.toFixed(meta.decimals), meta.unit)}
          {delta.deltaPercent != null && ` (${delta.deltaPercent > 0 ? '+' : ''}${delta.deltaPercent.toFixed(1)}%)`}
        </span>
      )}
      hint={moved ? 'vs last scan' : `${arrow} vs last scan`}
    />
  )
}

// Deliberately no colour-coded "good/bad" arrow (green-up/red-down or the
// reverse) — whether a rising number is welcome depends on the field AND the
// person's own goal (this table has no concept of one), so every arrow stays
// neutral ink, same reasoning as WeeklyChangesPanel's un-scored change flags.
export function BodyCompStatGrid({
  latest, previous, fields = BODY_COMP_FIELDS,
}: {
  latest: BodyCompositionReport
  previous: BodyCompositionReport | null
  fields?: BodyCompFieldMeta[]
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
      {fields.filter(f => Number.isFinite(latest[f.key])).map(f => (
        <StatCard key={f.key} fieldKey={f.key} value={latest[f.key]} delta={deltaFor(latest, previous, f.key)} />
      ))}
    </div>
  )
}
