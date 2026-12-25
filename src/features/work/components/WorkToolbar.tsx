import { useState } from 'react'
import { LayoutGrid, List, Search, SlidersHorizontal, SquarePen } from 'lucide-react'
import type { TaskPriority } from '../../todo/types'
import { Button, IconButton, SegmentedControl } from '../../../shared/ui'
import { ModalShell } from '../../../shared/modals'
import { todayStr } from '../../../shared/utils/dateUtils'
import { parseQuickAdd } from '../../items/quickAdd'
import { useQuickAdd } from '../../items/useQuickAdd'
import { ReadAsLine } from '../../items/components/ReadAsLine'
import { Select } from '../../../shared/components/Select'

export type ViewMode = 'board' | 'list'
export type PrioFilter = 'all' | TaskPriority

interface Props {
  view: ViewMode
  onViewChange: (v: ViewMode) => void
  search: string
  onSearchChange: (v: string) => void
  prio: PrioFilter
  onPrioChange: (v: PrioFilter) => void
}

const PRIO_OPTIONS: { value: PrioFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' },
]

// View switch + quick add + filters. Search and priority sit inline from sm:
// and collapse into one filter sheet on phones. They wrap as ONE group, and
// quick add gives way down to 12rem first, so in List view's 48rem track
// (1469) everything fits on one line, and at 1280 the two filters move to
// the next line together instead of leaving priority alone on it.
export default function WorkToolbar({
  view, onViewChange, search, onSearchChange, prio, onPrioChange,
}: Props) {
  // Quick add (step 3 of the item screen plan): read as Home's and the item screen's title read it, Enter adds a Work
  // item at once through the one item save; ✎ takes the text to the item screen instead.
  const quick = useQuickAdd('work')
  const today = todayStr()
  const [quickTitle, setQuickTitle] = useState('')
  const [keepText, setKeepText] = useState(false)
  const parse = keepText ? null : parseQuickAdd(quickTitle, today)
  const [filterOpen, setFilterOpen] = useState(false)
  const filtersActive = search.trim() !== '' || prio !== 'all'

  const clear = () => { setQuickTitle(''); setKeepText(false) }
  function submitQuickAdd(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' || !quickTitle.trim()) return
    void quick.add(quickTitle, parse, today)
    clear()
  }
  function openScreen() {
    quick.open(quickTitle, keepText, today)
    clear()
  }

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

      <div className="order-last flex w-full items-center gap-1.5 sm:order-none sm:w-auto sm:min-w-[12rem] sm:max-w-md sm:flex-1">
        <input
          value={quickTitle}
          onChange={e => { setQuickTitle(e.target.value); if (!e.target.value.trim()) setKeepText(false) }}
          onKeyDown={submitQuickAdd}
          placeholder="Quick add — e.g. Review 14:00 (Enter)"
          aria-label="Quick add a work task"
          disabled={quick.busy}
          className="input min-w-0 flex-1 disabled:opacity-50"
        />
        <IconButton label={quickTitle.trim() ? 'Open it in the item screen' : 'New item'} bordered onClick={openScreen}><SquarePen /></IconButton>
      </div>
      {parse && (
        <div className="order-last w-full"><ReadAsLine parse={parse} start={today} onKeepText={() => setKeepText(true)} /></div>
      )}

      <div className="hidden items-center gap-2 sm:flex">
        <label className="relative w-56">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" />
          <input
            value={search}
            onChange={e => onSearchChange(e.target.value)}
            placeholder="Search tasks"
            aria-label="Search tasks"
            className="input pl-9"
          />
        </label>
        <Select
          value={prio}
          onChange={e => onPrioChange(e.target.value as PrioFilter)}
          aria-label="Priority filter"
          className="select w-auto"
        >
          <option value="all">All priorities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
      </div>

      <IconButton label="Filter tasks" bordered onClick={() => setFilterOpen(true)} className="relative ml-auto sm:hidden">
        <SlidersHorizontal />
        {filtersActive && <span aria-hidden className="absolute right-2 top-2 h-2 w-2 rounded-full bg-accent-500" />}
      </IconButton>

      <ModalShell
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filter tasks"
        size="sm"
        footer={
          <div className="flex items-center justify-between gap-3">
            <Button variant="ghost" onClick={() => { onSearchChange(''); onPrioChange('all') }} disabled={!filtersActive}>Clear</Button>
            <Button variant="primary" onClick={() => setFilterOpen(false)}>Done</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="work-filter-search" className="field-label">Search</label>
            <input id="work-filter-search" value={search} onChange={e => onSearchChange(e.target.value)} placeholder="Search tasks" className="input" />
          </div>
          <div>
            <span className="field-label">Priority</span>
            <SegmentedControl<PrioFilter> fullWidth size="sm" value={prio} onChange={onPrioChange} options={PRIO_OPTIONS} />
          </div>
        </div>
      </ModalShell>
    </div>
  )
}
