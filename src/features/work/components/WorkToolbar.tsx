import { useState } from 'react'
import { LayoutGrid, List } from 'lucide-react'
import type { TaskPriority } from '../../todo/types'
import { SegmentedControl } from '../../../shared/ui'
import { FilterChips, FilterSheet } from '../../../shared/components/FilterSheet'
import { FiltersButton, ListSearch } from '../../../shared/components/ListBar'
import { QuickAddLine } from '../../items/components/QuickAddLine'
import { PRIORITY_LABEL } from '../../todo/taskTones'
import { useTodayStr } from '../../../shared/hooks/useToday'

export type ViewMode = 'board' | 'list'
export type PrioFilter = 'all' | TaskPriority

interface Props {
  view: ViewMode
  onViewChange: (v: ViewMode) => void
  search: string
  onSearchChange: (v: string) => void
  prio: PrioFilter
  onPrioChange: (v: PrioFilter) => void
  /** How many tasks the search leaves with each priority, and with the picked one. */
  counts: Record<TaskPriority, number>
  shown: number
}

const PRIORITIES: readonly TaskPriority[] = ['high', 'medium', 'low']

// View switch, search and filters, then quick add: two lines on a phone, one
// from a tablet up. Search and quick add give way together, so the bar keeps
// its one line in both views (List's track is 48rem at 1469).
export default function WorkToolbar({ view, onViewChange, search, onSearchChange, prio, onPrioChange, counts, shown }: Props) {
  // Quick add (step 3 of the item screen plan): read as Home's and the item screen's title read it, Enter adds a Work
  // item at once through the one item save; ✎ takes the text to the item screen instead.
  const today = useTodayStr()
  const [filterOpen, setFilterOpen] = useState(false)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl<ViewMode>
        view
        value={view}
        onChange={onViewChange}
        options={[
          { value: 'board', label: <><LayoutGrid aria-hidden className="h-4 w-4" />Board</> },
          { value: 'list', label: <><List aria-hidden className="h-4 w-4" />List</> },
        ]}
      />
      <ListSearch value={search} onChange={onSearchChange} label="Search tasks" placeholder="Search" name="work-search" className="min-w-0 flex-1 sm:min-w-[9rem] sm:max-w-[13rem]" />
      <FiltersButton picked={prio === 'all' ? 0 : 1} label={prio === 'all' ? 'Filters' : `Filters: ${PRIORITY_LABEL[prio]} priority`} onClick={() => setFilterOpen(true)} />

      <QuickAddLine
        domain="work" day={today} label="Quick add a work task" placeholder="Add — e.g. Review 14:00" name="work-quick-add" toScreen
        className="w-full sm:w-auto sm:min-w-[17rem] sm:max-w-xl sm:flex-1" linesClassName="flex w-full flex-col gap-1"
      />

      {filterOpen && (
        <FilterSheet shown={shown} picked={prio !== 'all'} resetTip="Reset — every priority" onReset={() => onPrioChange('all')} onClose={() => setFilterOpen(false)}>
          <FilterChips
            label="Priority" all="All" onClear={() => onPrioChange('all')}
            options={PRIORITIES.map(p => ({ value: p, label: PRIORITY_LABEL[p], count: counts[p] }))}
            picked={prio === 'all' ? [] : [prio]} onToggle={p => onPrioChange(p === prio ? 'all' : p as TaskPriority)}
          />
        </FilterSheet>
      )}
    </div>
  )
}
