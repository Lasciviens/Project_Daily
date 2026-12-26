import { cx } from '../../../shared/ui'
import {
  DATE_WINDOWS, showsRoutineFilter, type DateWindow, type DecisionFilters, type MuscleOption, type RoutineOption,
} from './decisionFilters'
import type { EvidenceLevel } from '../progress-engine/types'
import { Select } from '../../../shared/components/Select'
import { ListSearch } from '../../../shared/components/ListBar'

// The exercise list's search and filters, inside the card's filter sheet (the list has one order, the next session's):
// the search, then a two-column grid of selects, each under its name. Which exercises a filter keeps is decided in
// decisionFilters.ts — this only renders the controls.

const FILTER_SELECT = 'select w-full min-w-0'

function MuscleChoices({ options }: { options: readonly MuscleOption[] }) {
  const main = options.filter(o => o.major)
  const other = options.filter(o => !o.major)
  const list = (items: readonly MuscleOption[]) => items.map(o => <option key={o.slug} value={o.slug}>{o.label}</option>)
  if (main.length === 0 || other.length === 0) return <>{list(options)}</>
  return (
    <>
      <optgroup label="Main muscles">{list(main)}</optgroup>
      <optgroup label="Other muscles">{list(other)}</optgroup>
    </>
  )
}

interface Props {
  /** The filters that apply (effectiveFilters): a pick no longer offered reads Any. */
  filters: DecisionFilters
  onChange: (patch: Partial<DecisionFilters>) => void
  muscles: readonly MuscleOption[]
  routines: readonly RoutineOption[]
}

export function DecisionFilterBar({ filters, onChange, muscles, routines }: Props) {
  const showMuscle = muscles.length > 0
  const showRoutine = showsRoutineFilter(routines)
  return (
    <div className="flex flex-col gap-4">
      <ListSearch value={filters.query} onChange={query => onChange({ query })} label="Search exercise" placeholder="Search exercise…"
        name="exercise-search" slash={false} className="w-full" />
      <div className="grid grid-cols-2 gap-3">
        {showMuscle && (
          <label className={cx('min-w-0', !showRoutine && 'col-span-2')}>
            <span className="field-label">Muscle</span>
            <Select value={filters.muscle} onChange={e => onChange({ muscle: e.target.value })} className={FILTER_SELECT}>
              <option value="any">Any</option>
              <MuscleChoices options={muscles} />
            </Select>
          </label>
        )}
        {showRoutine && (
          <label className={cx('min-w-0', !showMuscle && 'col-span-2')}>
            <span className="field-label">Routine</span>
            <Select value={filters.routineId} onChange={e => onChange({ routineId: e.target.value })} className={FILTER_SELECT}>
              <option value="any">Any</option>
              {routines.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
            </Select>
          </label>
        )}
        <label className="min-w-0">
          <span className="field-label">Evidence</span>
          <Select value={filters.evidence} onChange={e => onChange({ evidence: e.target.value as 'any' | EvidenceLevel })} className={FILTER_SELECT}>
            <option value="any">Any</option>
            <option value="limited">Limited</option>
            <option value="moderate">Moderate</option>
            <option value="strong">Strong</option>
          </Select>
        </label>
        <label className="min-w-0">
          <span className="field-label">Window</span>
          <Select value={filters.window} onChange={e => onChange({ window: e.target.value as DateWindow })} className={FILTER_SELECT}>
            {DATE_WINDOWS.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
          </Select>
        </label>
      </div>
    </div>
  )
}
