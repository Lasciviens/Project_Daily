import { useState, type ReactNode } from 'react'
import { NO_FILTERS, SORT_LABEL, type ShopSort, type WishlistFilters } from '../shopModel'
import type { ShopCategory } from '../types'
import { FilterSheet } from '../../../shared/components/FilterSheet'
import { FiltersButton, ListSearch, SortPick } from '../../../shared/components/ListBar'
import { Select } from '../../../shared/components/Select'

/** Each order with the word a phone's button has room for. */
const SHORT: Partial<Record<ShopSort, string>> = { 'price-desc': 'Price ↓', 'price-asc': 'Price ↑', planned: 'Buy-on' }
const SORTS = (Object.keys(SORT_LABEL) as ShopSort[]).map(value => ({ value, label: SORT_LABEL[value], short: SHORT[value] }))

/** Search, the order, the filters (a sheet) and `fold` (fold all categories), in one line. */
export function ShopFilters({ filters, onChange, sort, onSort, categories, shown, fold }: {
  filters: WishlistFilters
  onChange: (f: WishlistFilters) => void
  sort: ShopSort
  onSort: (s: ShopSort) => void
  categories: readonly ShopCategory[]
  /** How many wishes the filters leave. */
  shown: number
  fold?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const tops = categories.filter(c => !c.parent_id)
  const set = (patch: Partial<WishlistFilters>) => onChange({ ...filters, ...patch })
  const picked = Number(filters.category !== 'all') + Number(filters.region !== 'all') + Number(filters.priority !== 'all')

  return (
    <div className="@container flex items-center gap-2">
      <ListSearch bar value={filters.q} onChange={q => set({ q })} label="Search the wishlist" placeholder="Search" name="shop-wishlist" />
      <SortPick value={sort} options={SORTS} onChange={onSort} className="input-bar" />
      <FiltersButton bar picked={picked} label={picked ? `Filters (${picked} on)` : 'Filters'} onClick={() => setOpen(true)} />
      {fold && <span className="ml-auto shrink-0">{fold}</span>}
      {open && (
        <FilterSheet shown={shown} picked={picked > 0} resetTip="Reset — clear the filters" onReset={() => onChange({ ...NO_FILTERS, q: filters.q })} onClose={() => setOpen(false)}>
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
          <label className="block">
            <span className="field-label">Where to buy</span>
            <Select value={filters.region} onChange={e => set({ region: e.target.value as WishlistFilters['region'] })} aria-label="Where to buy" className="select">
              <option value="all">Anywhere</option>
              <option value="NO">🇳🇴 Norway</option>
              <option value="TR">🇹🇷 Turkey</option>
              <option value="none">No country set</option>
            </Select>
          </label>
          <label className="block">
            <span className="field-label">Priority</span>
            <Select value={filters.priority} onChange={e => set({ priority: e.target.value as WishlistFilters['priority'] })} aria-label="Priority" className="select">
              <option value="all">Any priority</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </Select>
          </label>
        </FilterSheet>
      )}
    </div>
  )
}
