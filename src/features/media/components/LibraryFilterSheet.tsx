import { useMemo, type ReactNode } from 'react'
import { JUSTWATCH_CREDIT } from '../../../integrations/tmdb/client'
import { FilterChips, FilterSheet } from '../../../shared/components/FilterSheet'
import { Skeleton } from '../../../shared/ui'
import type { useLibraryServices } from '../hooks/useWatchServices'
import { filterGroups, type FilterGroup } from '../libraryFilterGroups'
import { filterCount, uncheckedCount } from '../libraryFilters'
import type { LibraryItem } from '../libraryModel'
import type { FilterKind, LibraryFilters } from '../libraryPlace'

type Watch = ReturnType<typeof useLibraryServices>

const Again = ({ what, onClick }: { what: string; onClick: () => void }) => (
  <span>{what} <button type="button" onClick={onClick} className="min-h-[32px] font-semibold text-accent-600">Try again</button></span>
)

/** Where to watch: the services these titles are on in Norway. A title nobody has checked yet is counted in words, never taken for one that streams nowhere. */
function WatchGroup({ group, picked, onToggle, watch, unchecked }: {
  group: FilterGroup; picked: readonly string[]; onToggle: (value: string) => void; watch: Watch; unchecked: number
}) {
  const under: ReactNode[] = watch.isLoading ? [<Skeleton key="wait" className="h-9 w-2/3 [@media(pointer:coarse)]:h-11" />]
    : watch.isError ? [<Again key="failed" what="This couldn't be read." onClick={watch.retry} />]
    : [
      group.choices.length === 0 && unchecked === 0 && <span key="none">Nothing here streams in Norway now</span>,
      unchecked > 0 && <span key="unchecked" className="tabular-nums">{unchecked.toLocaleString('en-GB')} not checked yet</span>,
      watch.mineFailed && <Again key="mine" what="Your services couldn't be read." onClick={watch.retry} />,
      <span key="credit">{JUSTWATCH_CREDIT}</span>,
    ]
  return (
    <FilterChips label={group.label} options={group.choices} picked={picked} onToggle={onToggle}>
      <p className={`flex flex-wrap gap-x-3 gap-y-1 text-meta text-fg-muted ${group.choices.length > 0 ? 'mt-2' : ''}`}>{under}</p>
    </FilterChips>
  )
}

/** The library's filters: every kind this type and status has something of, each choice with the titles it would leave. */
export function LibraryFilterSheet({ items, filters, shown, watch, onToggle, onReset, onClose }: {
  items: readonly LibraryItem[]; filters: LibraryFilters; shown: number; watch: Watch
  onToggle: (kind: FilterKind, value: string) => void; onReset: () => void; onClose: () => void
}) {
  const groups = useMemo(() => filterGroups(items, filters), [items, filters])
  return (
    <FilterSheet shown={shown} picked={filterCount(filters) > 0} resetTip="Reset every filter" onReset={onReset} onClose={onClose}>
      {groups.map(g => {
        const chips = { picked: filters[g.kind], onToggle: (v: string) => onToggle(g.kind, v) }
        if (g.kind === 'watch') return <WatchGroup key={g.kind} group={g} {...chips} watch={watch} unchecked={watch.byId ? uncheckedCount(items, filters) : 0} />
        return g.choices.length > 0 && <FilterChips key={g.label} label={g.label} options={g.choices} {...chips} />
      })}
    </FilterSheet>
  )
}
