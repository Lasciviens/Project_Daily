import { useState, type ReactNode } from 'react'
import { LayoutGrid, LayoutList, List } from 'lucide-react'
import { SegmentedControl, SwitchLine, cx } from '../../../../shared/ui'
import { useElementWidthRem } from '../../../../shared/hooks/useElementWidth'
import { OWNED_SORT_LABEL, type OwnedFilters, type OwnedShow, type OwnedSort } from '../../ownModel'
import { filterRowMode } from '../../ownedRow'
import type { OwnedLayout } from '../../hooks/useOwnedLayout'
import type { ShopCategory } from '../../types'
import { FilterSheet } from '../../../../shared/components/FilterSheet'
import { FiltersButton, ListSearch, SortPick } from '../../../../shared/components/ListBar'
import { Select } from '../../../../shared/components/Select'

/** The three ways to see Owned's things: the compact rows (the default), a line each, or big pictures. */
const LAYOUTS: { value: OwnedLayout; label: string; icon: ReactNode }[] = [
  { value: 'rows', label: 'Rows', icon: <LayoutList aria-hidden className="h-4 w-4" /> },
  { value: 'lines', label: 'List', icon: <List aria-hidden className="h-4 w-4" /> },
  { value: 'pictures', label: 'Big pictures', icon: <LayoutGrid aria-hidden className="h-4 w-4" /> },
]

/**
 * The bar above your things — every control one height (36px, 44 on touch; owner, 23.11.2026): search, what to show
 * (yours / sold or gone / all — a tab, not a filter), the order and Filters (category, money chain and "bought to
 * sell" in a sheet). It measures its own width (`filterRowMode`): ONE line wherever it fits, two on a phone. The view
 * switch (rows · list · big pictures) and Fold all are icons at its end — the list's own edge.
 */
export function OwnedFiltersCard({ filters, onChange, sort, onSort, categories, chains, shown, fold, layout, onLayout }: {
  filters: OwnedFilters
  onChange: (f: OwnedFilters) => void
  sort: OwnedSort
  onSort: (s: OwnedSort) => void
  categories: readonly ShopCategory[]
  /** The money chains to pick from: id and name (or path). */
  chains: readonly { id: string; title: string }[]
  /** How many things the filters leave. */
  shown: number
  /** Fold / open all categories: an icon button. */
  fold?: ReactNode
  layout: OwnedLayout
  onLayout: (l: OwnedLayout) => void
}) {
  const [open, setOpen] = useState(false)
  const { ref, width } = useElementWidthRem<HTMLDivElement>()
  const set = (patch: Partial<OwnedFilters>) => onChange({ ...filters, ...patch })
  const picked = Number(filters.category !== 'all') + Number(filters.resaleOnly) + Number(filters.chain !== 'all')
  const oneLine = filterRowMode(width) === 'line'
  const tops = categories.filter(c => !c.parent_id).sort((a, b) => a.name.localeCompare(b.name))
  const search = <ListSearch bar value={filters.q} onChange={q => set({ q })} label="Search your things" placeholder="Search" name="shop-owned" className={oneLine ? 'min-w-0 flex-[0_1_16rem]' : 'min-w-0 flex-1'} />
  const seg = (
    <div className={cx(oneLine ? 'shrink-0' : 'min-w-0 flex-1')}>
      <SegmentedControl<OwnedShow> size="sm" fullWidth={!oneLine} value={filters.show} onChange={show => set({ show })}
        options={[{ value: 'mine', label: 'Mine', tip: 'Mine — still yours' }, { value: 'gone', label: 'Gone', tip: 'Gone — sold or gone' }, { value: 'all', label: 'All', tip: 'All — yours and gone' }]} />
    </div>
  )
  const order = (
    <>
      <SortPick value={sort} options={(Object.keys(OWNED_SORT_LABEL) as OwnedSort[]).map(value => ({ value, label: OWNED_SORT_LABEL[value] }))} onChange={onSort} className="input-bar" />
      <FiltersButton bar picked={picked} label={picked ? `Filters (${picked} on)` : 'Filters'} onClick={() => setOpen(true)} />
    </>
  )
  const tools = (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      {fold}
      <SegmentedControl<OwnedLayout> size="sm" label="How to show your things" value={layout} onChange={onLayout}
        options={LAYOUTS.map(l => ({ value: l.value, tip: l.label, label: <span className="flex items-center">{l.icon}</span> }))} />
    </div>
  )
  return (
    <div ref={ref} className="flex min-w-0 flex-col gap-2">
      {oneLine ? (
        <div className="flex items-center gap-2">{search}{seg}{order}{tools}</div>
      ) : (
        <>
          <div className="flex items-center gap-2">{search}{order}</div>
          <div className="flex items-center gap-2">{seg}{tools}</div>
        </>
      )}
      {open && (
        <FilterSheet shown={shown} picked={picked > 0} resetTip="Reset — clear the filters" onReset={() => set({ category: 'all', chain: 'all', resaleOnly: false })} onClose={() => setOpen(false)}>
          <label className="block">
            <span className="field-label">Category</span>
            <Select value={filters.category} onChange={e => set({ category: e.target.value })} aria-label="Category" className="select">
              <option value="all">All categories</option>
              {tops.map(t => [
                <option key={t.id} value={t.id}>{t.name}</option>,
                ...categories.filter(c => c.parent_id === t.id).sort((a, b) => a.name.localeCompare(b.name))
                  .map(c => <option key={c.id} value={c.id}>{`${t.name} › ${c.name}`}</option>),
              ])}
              <option value="none">No category</option>
            </Select>
          </label>
          {chains.length > 0 && (
            <label className="block">
              <span className="field-label">Money chain</span>
              <Select value={filters.chain} onChange={e => set({ chain: e.target.value })} aria-label="Money chain" className="select">
                <option value="all">All chains</option>
                {chains.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
              </Select>
            </label>
          )}
          <SwitchLine label="To sell" tip="To sell — only things bought to sell" on={filters.resaleOnly} onChange={v => set({ resaleOnly: v })} />
        </FilterSheet>
      )}
    </div>
  )
}
