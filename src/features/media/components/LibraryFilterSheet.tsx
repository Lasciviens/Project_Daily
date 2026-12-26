import { useMemo } from 'react'
import { JUSTWATCH_CREDIT } from '../../../integrations/tmdb/client'
import { FailedRead } from '../../../shared/components/FailedRead'
import { FilterChips, FilterSheet } from '../../../shared/components/FilterSheet'
import { Skeleton } from '../../../shared/ui'
import type { useLibraryServices } from '../hooks/useWatchServices'
import { filterGroups, type FilterGroup } from '../libraryFilterGroups'
import { filterCount, uncheckedCount } from '../libraryFilters'
import type { LibraryItem } from '../libraryModel'
import type { FilterKind, LibraryFilters } from '../libraryPlace'
import { num } from '../../../shared/utils/number'

type Watch = ReturnType<typeof useLibraryServices>

/** Where to watch: the services these titles are on in Norway. A title nobody has checked yet is counted in words, never taken for one that streams nowhere. */
function WatchGroup({ group, picked, onToggle, watch, unchecked }: {
  group: FilterGroup; picked: readonly string[]; onToggle: (value: string) => void; watch: Watch; unchecked: number
}) {
  const failed = watch.isLoading ? null : watch.isError ? 'where these stream' : watch.mineFailed ? 'your services' : null
  return (
    <FilterChips label={group.label} options={group.choices} picked={picked} onToggle={onToggle}>
      {failed && <FailedRead what={failed} onRetry={watch.retry} />}
      {watch.isLoading ? <Skeleton className="h-9 w-2/3 [@media(pointer:coarse)]:h-11" /> : !watch.isError && (
        <p className={`flex flex-wrap gap-x-3 gap-y-1 text-meta text-fg-muted ${group.choices.length > 0 ? 'mt-2' : ''}`}>
          {group.choices.length === 0 && unchecked === 0 && <span>Nothing here streams in Norway now</span>}
          {unchecked > 0 && <span className="tabular-nums">{num(unchecked)} not checked yet</span>}
          <span>{JUSTWATCH_CREDIT}</span>
        </p>
      )}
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
