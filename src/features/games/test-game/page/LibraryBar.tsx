import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { IconButton, ToneDot, Truncate, cx } from '../../../../shared/ui'
import { FieldMultiSelect, FieldSelect, type FieldChoice } from '../../../../shared/components/FieldSelect'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import type { PlayStatus } from '../../types'
import { ALL_PLATFORMS, SORT_LABEL, STATUS_FILTERS, STATUS_TEXT, multiLabel, platformLabels, type PlatformGroup, type StatusCounts, type TgSort } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { PlatformIcon } from '../components/platformArt'
import { dialogIsOpen, isTypingTarget } from '../components/tgKeys'
import { GameFilterSheet } from './GameFilterSheet'

const n = (x: number) => x.toLocaleString('en-GB')
const SORTS: FieldChoice<TgSort>[] = (Object.keys(SORT_LABEL) as TgSort[]).map(value => ({ value, label: SORT_LABEL[value] }))
const STATUSES = STATUS_FILTERS.filter((s): s is PlayStatus => s !== 'all')
/** A choice's button: the search field's own look, as wide as its room on a phone and as its words on a wide card. */
const PICK = 'input flex cursor-pointer items-center justify-between gap-1.5 text-left font-medium'

const Chevron = () => <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />

/** The search field. "/" jumps to it (⌘K / Ctrl+K is the app's own search, over everything). */
function SearchField({ total }: { total: number | null }) {
  const search = useTestGameStore(s => s.search)
  const setSearch = useTestGameStore(s => s.setSearch)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || isTypingTarget(e.target) || dialogIsOpen(e.target)) return
      e.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="relative min-w-0 flex-1 @[40rem]:max-w-md">
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" />
      <input
        ref={input} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck={false} name="games-query"
        aria-label="Search games" aria-keyshortcuts="/"
        placeholder={total ? `Search ${n(total)} games…` : 'Search games…'}
        value={search} onChange={e => setSearch(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur() // the phone's keyboard goes, the covers show
          if (e.key !== 'Escape') return
          e.preventDefault()
          if (search) setSearch(''); else e.currentTarget.blur()
        }}
        className={cx('input pl-9', search && 'pr-10')}
      />
      {search && (
        <button
          type="button" aria-label="Clear search" title="Clear search" onClick={() => { setSearch(''); input.current?.focus() }}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-input text-fg-muted [@media(hover:hover)]:hover:text-fg"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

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
      buttonClassName={cx(PICK, 'min-w-0 flex-1 @[40rem]:w-auto @[40rem]:min-w-[10em] @[40rem]:flex-none')}
    >
      <span className="flex min-w-0 items-center gap-1">
        {statuses.length === 1 && <ToneDot tone={PLAY_STATUS_TONE[statuses[0]]} />}
        {all ? <><span className="@[40rem]:hidden">All</span><span className="hidden @[40rem]:inline">All statuses</span></> : <Truncate>{multiLabel(statuses, '', 'statuses', s => STATUS_TEXT[s as PlayStatus])}</Truncate>}
        {/* The number stands beside "All" on a phone and beside a pick on a wide card: never both words and number in a phone's half row. */}
        <span className={cx('shrink-0 tabular-nums text-fg-muted', all ? '@[40rem]:hidden' : 'hidden @[40rem]:inline')}>{count > 0 || !all ? `· ${n(count)}` : ''}</span>
      </span>
      <Chevron />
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
      buttonClassName={cx(PICK, 'min-w-0 flex-1 @[40rem]:w-auto @[40rem]:min-w-[10em] @[40rem]:max-w-[14em] @[40rem]:flex-none')}
    >
      {shown => <><Truncate>{shown?.label ?? 'All platforms'}</Truncate><Chevron /></>}
    </FieldSelect>
  )
}

function SortPick() {
  const sort = useTestGameStore(s => s.sort)
  const setSort = useTestGameStore(s => s.setSort)
  return (
    <FieldSelect
      value={sort} options={SORTS} onChange={setSort} label="Sort" align="end" long
      buttonClassName={cx(PICK, '!w-auto min-w-[9.5em] max-w-[12em] shrink-0 @[40rem]:order-last @[40rem]:ml-auto')}
    >
      {shown => <><Truncate>{shown?.label ?? SORT_LABEL.recent}</Truncate><Chevron /></>}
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
  const filters = (
    <span className="relative shrink-0">
      <IconButton bordered label={picked ? `Filters — genre and studio (${picked} picked)` : 'Filters — genre and studio'} onClick={() => setOpen(true)} className="!h-10 !w-10 !rounded-input [@media(pointer:coarse)]:!h-11 [@media(pointer:coarse)]:!w-11">
        <SlidersHorizontal aria-hidden />
      </IconButton>
      {picked > 0 && <span aria-hidden className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent-500 px-1 text-micro font-bold tabular-nums text-on-accent ring-2 ring-surface">{picked}</span>}
    </span>
  )
  return (
    <div className="flex flex-col gap-2 @[40rem]:flex-row @[40rem]:items-center">
      <div className="flex min-w-0 items-center gap-2 @[40rem]:contents">
        {/* A phone's field has room for the words only. */}
        <SearchField total={phone ? null : total} />
        {queue ? filters : <SortPick />}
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
