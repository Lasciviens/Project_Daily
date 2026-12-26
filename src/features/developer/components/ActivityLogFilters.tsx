import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button, RefreshButton, SegmentedControl, cx } from '../../../shared/ui'
import { DateTimeInput } from '../../../shared/components/TimeField'
import { FilterChips, FilterSheet } from '../../../shared/components/FilterSheet'
import { FiltersButton } from '../../../shared/components/ListBar'
import { haptic } from '../../../shared/utils/haptics'
import { friendlyTable } from './activityLogMeta'
import type { AuditLog } from '../hooks/useLogs'

// The Activity tab's bar, at every width: how far back (the glass switch), the filters (FiltersButton → FilterSheet:
// Type, Operation, Actor and the exact window), Refresh and the log's own Clear all (a delete that asks, not a filter).

const RANGES = [
  { value: '1', label: '1 hour' },
  { value: '24', label: '24 hours' },
  { value: '168', label: '7 days' },
  { value: '720', label: '30 days' },
]

const OPERATIONS = [{ value: 'INSERT', label: 'Created' }, { value: 'UPDATE', label: 'Updated' }, { value: 'DELETE', label: 'Deleted' }]
const ACTORS = [{ value: 'web', label: 'You' }, { value: 'service', label: 'AI / sync' }]

/** One end of the exact window, 'YYYY-MM-DDTHH:MM' ('' = open): a day, then its 24-hour time. */
function WindowEnd({ label, value, startTime, onChange }: {
  label: 'From' | 'To'; value: string; startTime: string; onChange: (v: string) => void
}) {
  const [day, time = startTime] = value.split('T')
  return (
    <DateTimeInput optional label={label} date={day} time={time} onChange={(d, t) => onChange(d ? `${d}T${t}` : '')} className="input w-[13rem]" />
  )
}

export interface ActivityFilterState {
  rangeHours: number
  customFrom: string
  customTo: string
  tableFilter: string
  opFilter: string
  actorFilter: string
}

interface Props extends ActivityFilterState {
  set: (patch: Partial<ActivityFilterState>) => void
  /** The window's loaded rows: the chips' counts come from them. */
  logs: AuditLog[]
  /** How many rows the filters leave. */
  shown: number
  hasLogs: boolean
  /** The log is loading and had entries last time: Clear all keeps its room (unseen) until they land. */
  clearRoom: boolean
  isFetching: boolean
  onRefresh: () => void
  onClear: () => void
  clearing: boolean
}

export function ActivityLogFilters({
  rangeHours, customFrom, customTo, tableFilter, opFilter, actorFilter,
  set, logs, shown, hasLogs, clearRoom, isFetching, onRefresh, onClear, clearing,
}: Props) {
  const [filtersOpen, setFiltersOpen] = useState(false)
  const usingCustom = !!(customFrom || customTo)
  const activeFilterCount =
    (tableFilter !== 'all' ? 1 : 0) + (opFilter !== 'all' ? 1 : 0) +
    (actorFilter !== 'all' ? 1 : 0) + (usingCustom ? 1 : 0)

  // Each chip's count: the rows it would leave with the other two filters as they are.
  const matches = (l: AuditLog, skip: 'table' | 'op' | 'actor') =>
    (skip === 'table' || tableFilter === 'all' || l.table_name === tableFilter) &&
    (skip === 'op' || opFilter === 'all' || l.operation === opFilter) &&
    (skip === 'actor' || actorFilter === 'all' || l.actor === actorFilter)
  // A picked type with no row in this window keeps its chip, so it can be unticked.
  const tables = [...new Set([...logs.map(l => l.table_name), ...(tableFilter !== 'all' ? [tableFilter] : [])])].sort()
  const tableChips = tables.map(t => ({ value: t, label: friendlyTable(t), count: logs.filter(l => l.table_name === t && matches(l, 'table')).length }))
  const opChips = OPERATIONS.map(o => ({ ...o, count: logs.filter(l => l.operation === o.value && matches(l, 'op')).length }))
  const actorChips = ACTORS.map(a => ({ ...a, count: logs.filter(l => l.actor === a.value && matches(l, 'actor')).length }))
  // One choice each: a tap on the picked chip goes back to all.
  const one = (value: string) => (value === 'all' ? [] : [value])
  const pick = (key: 'tableFilter' | 'opFilter' | 'actorFilter', now: string) => (v: string) => set({ [key]: v === now ? 'all' : v })

  const clearWindow = () => set({ customFrom: '', customTo: '' })

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className={cx('max-w-full', usingCustom && 'opacity-50')}>
        <SegmentedControl fit size="sm" label="Time range" value={String(rangeHours)} options={RANGES}
          onChange={h => set({ rangeHours: Number(h), customFrom: '', customTo: '' })} />
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        <FiltersButton picked={activeFilterCount} label="Filters: type, operation, actor and an exact window" onClick={() => { haptic('light'); setFiltersOpen(true) }} />
        <RefreshButton what="the activity log" onClick={onRefresh} busy={isFetching} />
        {(hasLogs || clearRoom) && (
          <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={onClear} loading={clearing} className={clearRoom ? 'invisible' : 'text-danger'}>
            Clear all
          </Button>
        )}
      </div>

      {filtersOpen && (
        <FilterSheet
          shown={shown}
          picked={activeFilterCount > 0}
          resetTip="Reset — every type, operation and actor, and no exact window"
          onReset={() => set({ tableFilter: 'all', opFilter: 'all', actorFilter: 'all', customFrom: '', customTo: '' })}
          onClose={() => setFiltersOpen(false)}
        >
          <FilterChips label="Type" all="All" onClear={() => set({ tableFilter: 'all' })} options={tableChips} picked={one(tableFilter)} onToggle={pick('tableFilter', tableFilter)} />
          <FilterChips label="Operation" all="All" onClear={() => set({ opFilter: 'all' })} options={opChips} picked={one(opFilter)} onToggle={pick('opFilter', opFilter)} />
          <FilterChips label="Actor" all="All" onClear={() => set({ actorFilter: 'all' })} options={actorChips} picked={one(actorFilter)} onToggle={pick('actorFilter', actorFilter)} />
          <section className="flex flex-col gap-2">
            <h3 className="section-label">Exact window</h3>
            {/* An open day starts at 00:00 and ends at 23:59, so a day alone covers all of it. */}
            <WindowEnd label="From" value={customFrom} startTime="00:00" onChange={v => set({ customFrom: v })} />
            <WindowEnd label="To" value={customTo} startTime="23:59" onChange={v => set({ customTo: v })} />
            {usingCustom && (
              <Button size="sm" variant="ghost" onClick={clearWindow} className="self-start text-accent-600">Clear window</Button>
            )}
          </section>
        </FilterSheet>
      )}
    </div>
  )
}
