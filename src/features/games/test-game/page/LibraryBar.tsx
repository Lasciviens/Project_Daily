import { useState } from 'react'
import { ToneDot, Truncate, cx } from '../../../../shared/ui'
import { FieldMultiSelect, FieldSelect, type FieldChoice } from '../../../../shared/components/FieldSelect'
import { FiltersButton, LIST_PICK, ListSearch, PickChevron, SortPick, type SortChoice } from '../../../../shared/components/ListBar'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import type { PlayStatus } from '../../types'
import { ALL_PLATFORMS, SORT_LABEL, STATUS_FILTERS, STATUS_TEXT, multiLabel, platformLabels, type PlatformGroup, type StatusCounts, type TgSort } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { PlatformIcon } from '../components/platformArt'
import { GameFilterSheet } from './GameFilterSheet'
import { num as n } from '../../../../shared/utils/number'

/** A long name's word on a phone's button. */
const SHORT: Partial<Record<TgSort, string>> = { 'recent-asc': 'Longest ago', 'rating-asc': 'Lowest', added: 'Added', length: 'Shortest', 'length-desc': 'Longest', 'igdb-rating': 'IGDB' }
const SORTS: readonly SortChoice<TgSort>[] = (Object.keys(SORT_LABEL) as TgSort[]).map(value => ({ value, label: SORT_LABEL[value], short: SHORT[value] }))
const STATUSES = STATUS_FILTERS.filter((s): s is PlayStatus => s !== 'all')
function StatusPick({ counts }: { counts: StatusCounts }) {
  const statuses = useTestGameStore(s => s.statuses)
  const setStatuses = useTestGameStore(s => s.setStatuses)
  const options = STATUSES.map((s): FieldChoice<PlayStatus> => ({ value: s, label: STATUS_TEXT[s], count: counts[s], icon: <ToneDot tone={PLAY_STATUS_TONE[s]} /> }))
  const all = statuses.length === 0
  const count = all ? counts.all : statuses.reduce((sum, s) => sum + counts[s], 0)
  return (
    <FieldMultiSelect
      values={statuses} options={options} onChange={setStatuses} all={{ label: 'All statuses', count: counts.all }}
      label="Status" spoken={all ? 'all' : statuses.map(s => STATUS_TEXT[s]).join(', ')}
      buttonClassName={cx(LIST_PICK, 'min-w-0 flex-1 @[40rem]:w-auto @[40rem]:min-w-[10em] @[40rem]:flex-none')}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {statuses.length === 1 && <ToneDot tone={PLAY_STATUS_TONE[statuses[0]]} />}
        {all ? <><span className="@[40rem]:hidden">All</span><span className="hidden @[40rem]:inline">All statuses</span></> : <Truncate>{multiLabel(statuses, '', 'statuses', s => STATUS_TEXT[s as PlayStatus])}</Truncate>}
        {/* The number stands beside "All" on a phone and beside a pick on a wide card: never both words and number in a phone's half row. */}
        <span className={cx('shrink-0 tabular-nums text-fg-muted', all ? '@[40rem]:hidden' : 'hidden @[40rem]:inline')}>{count > 0 || !all ? n(count) : ''}</span>
      </span>
      <PickChevron />
    </FieldMultiSelect>
  )
}

function PlatformPick({ groups, platform, excluded }: { groups: PlatformGroup[]; platform: string; excluded: readonly string[] }) {
  const setPlatform = useTestGameStore(s => s.setPlatform)
  const all = groups.flatMap(g => g.platforms)
  // Two systems sharing a short name ("Arcade") are spelled out in full.
  const labels = platformLabels(all)
  const options: FieldChoice<string>[] = [
    { value: ALL_PLATFORMS, label: 'All platforms', count: all.reduce((sum, p) => sum + p.count, 0) },
    ...groups.flatMap(g => g.platforms.map(p => ({
      value: p.key, label: labels.get(p.key) ?? p.info.short, count: p.count, group: g.label,
      icon: <PlatformIcon family={p.info.family} className="h-[18px] w-[18px] shrink-0 text-fg-muted" />,
      hint: excluded.includes(p.key) ? 'Left out of stats' : undefined,
    }))),
  ]
  return (
    <FieldSelect
      value={platform} options={options} onChange={setPlatform} label="Platform" align="start" long
      buttonClassName={cx(LIST_PICK, 'min-w-0 flex-1 @[40rem]:w-auto @[40rem]:min-w-[10em] @[40rem]:max-w-[14em] @[40rem]:flex-none')}
    >
      {shown => <><Truncate>{shown?.label ?? 'All platforms'}</Truncate><PickChevron /></>}
    </FieldSelect>
  )
}

/**
 * What the open list is narrowed by: the search, the status, the platform and the sort, and behind Filters the genres
 * and studios. Two rows on a phone, one on a wide card. The Queue (`queue`) keeps its own order and every platform, so
 * it has the search and Filters only.
 */
export function LibraryBar({ lib, groups, platform, counts, total, shown, phone, queue = false }: {
  lib: TestGameLibrary
  groups: PlatformGroup[]
  platform: string
  counts: StatusCounts
  /** The list's games before the search and the filters. */
  total: number
  /** The games the filters leave. */
  shown: number
  phone: boolean
  queue?: boolean
}) {
  const [open, setOpen] = useState(false)
  const picked = useTestGameStore(s => s.genres.length + s.studios.length)
  const search = useTestGameStore(s => s.search)
  const setSearch = useTestGameStore(s => s.setSearch)
  const sort = useTestGameStore(s => s.sort)
  const setSort = useTestGameStore(s => s.setSort)
  const filters = <FiltersButton picked={picked} label={picked ? `Filters — genre and studio (${picked} picked)` : 'Filters — genre and studio'} onClick={() => setOpen(true)} />
  return (
    <div className="flex flex-col gap-2 @[40rem]:flex-row @[40rem]:items-center">
      <div className="flex min-w-0 items-center gap-2 @[40rem]:contents">
        {/* A phone's field has room for the words only. */}
        <ListSearch
          value={search} onChange={setSearch} label="Search games" name="games-query"
          placeholder={!phone && total ? `Search ${n(total)} games…` : 'Search games…'}
        />
        {queue ? filters : <SortPick value={sort} options={SORTS} onChange={setSort} className="@[40rem]:order-last @[40rem]:ml-auto" />}
      </div>
      {!queue && (
        <div className="flex min-w-0 items-center gap-2 @[40rem]:contents">
          <StatusPick counts={counts} />
          <PlatformPick groups={groups} platform={platform} excluded={lib.excludedPlatforms} />
          {filters}
        </div>
      )}
      {open && <GameFilterSheet lib={lib} queue={queue} shown={shown} onClose={() => setOpen(false)} />}
    </div>
  )
}
