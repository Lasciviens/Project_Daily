import { ArrowDownUp, Dices, ListChecks } from 'lucide-react'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { FiltersButton, LIST_ICON, LIST_PICK, PickChevron } from '../../../shared/components/ListBar'
import { IconButton, ToneDot, Truncate, cx } from '../../../shared/ui'
import { BUCKET_LABEL, BUCKET_ORDER, BUCKET_TONE, SORTS_OF, type LibraryBucket, type LibrarySort } from '../libraryModel'
import type { StatusPick } from '../libraryPlace'
import { TYPE_NOUN } from '../typePick'
import type { TypePick } from '../types'
import { MediaSearch } from './MediaSearch'
import { MediaTypeSwitch } from './MediaTypeSwitch'

/** Each order: its name in the list, and the word a phone's button has room for. */
const SORT: Record<LibrarySort, [name: string, word: string]> = {
  added: ['Recently added', 'Added'], title: ['Title', 'Title'], year: ['Release year', 'Year'], release: ['Release date', 'Release'],
  rating: ['Your rating', 'Rating'], rt: ['Rotten Tomatoes', 'RT'], length: ['Length', 'Length'], watched: ['Last watched', 'Watched'],
}
const n = (x: number) => x.toLocaleString('en-GB')
/** The arrows are left out on a phone's card, whose second row has four controls: the words come first. */
const ROOMY = 'hidden @[22rem]:block'

/** What the library is narrowed by: two rows on a phone, one on a wide card. */
export function LibraryBar({ type, onType, found, total, words, onWords, onClearWords, status, counts, onStatus, sort, onSort, picked, onFilters, onRandom, selecting, onSelect }: {
  type: TypePick; onType: (t: TypePick) => void
  /** While searching: how many titles of each type have the words. */
  found: Record<TypePick, string> | undefined
  /** The picked titles, whatever their status. */
  total: number
  words: string; onWords: (words: string) => void; onClearWords: () => void
  status: StatusPick; counts: Record<LibraryBucket, number>; onStatus: (s: StatusPick) => void
  sort: LibrarySort; onSort: (s: LibrarySort) => void
  /** How many filters are on. */
  picked: number; onFilters: () => void
  /** Opens one of the titles shown; absent while there are none. */
  onRandom: (() => void) | undefined
  /** Ticking several titles: on, and its button (off again when it is on); absent with nothing to tick. */
  selecting: boolean; onSelect: (() => void) | undefined
}) {
  const noun = TYPE_NOUN[type]
  const statuses: FieldChoice<StatusPick>[] = [
    { value: 'all', label: 'All', count: BUCKET_ORDER.reduce((sum, b) => sum + counts[b], 0) },
    ...BUCKET_ORDER.filter(b => counts[b] > 0 || b === status).map(b => ({ value: b, label: BUCKET_LABEL[b], count: counts[b], icon: <ToneDot tone={BUCKET_TONE[b]} /> })),
  ]
  return (
    // Above the covers, for the search's recent chips.
    <div className="relative z-10 flex flex-col gap-2 @[40rem]:flex-row @[40rem]:items-center">
      <div className="flex min-w-0 items-center gap-2 @[40rem]:contents">
        <MediaSearch className="min-w-0 flex-1 @[40rem]:max-w-md" value={words} onChange={onWords} onClear={onClearWords} label="Search the library" placeholders={[...(total ? [`Search ${n(total)} ${noun}…`] : []), `Search ${noun}…`, 'Search…']} />
        <MediaTypeSwitch value={type} onChange={onType} counts={found} tight />
        <IconButton bordered label="Pick for me — open one of the titles shown (R)" disabled={!onRandom} onClick={onRandom} className={cx(LIST_ICON, 'disabled:opacity-50 @[40rem]:order-last')}><Dices aria-hidden /></IconButton>
      </div>
      <div className="flex min-w-0 items-center gap-2 @[40rem]:contents">
        <FieldSelect
          value={status} options={statuses} onChange={onStatus} label="Status" align="start" long
          buttonClassName={cx(LIST_PICK, 'min-w-0 flex-1 @[40rem]:ml-auto @[40rem]:w-auto @[40rem]:min-w-[10em] @[40rem]:flex-none')}
        >
          {s => (
            <>
              {/* One line: with no room for both, the number wraps out of it and the status stays whole. */}
              <span className="flex h-6 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-hidden leading-6">
                <span className="flex min-w-0 max-w-full items-center gap-1.5">
                  {status !== 'all' && <ToneDot tone={BUCKET_TONE[status]} />}
                  <Truncate>{s?.label ?? 'All'}</Truncate>
                </span>
                <span className="tabular-nums text-fg-muted">{n(s?.count ?? 0)}</span>
              </span>
              <PickChevron className={ROOMY} />
            </>
          )}
        </FieldSelect>
        <FieldSelect
          value={sort} options={SORTS_OF[type].map(value => ({ value, label: SORT[value][0] }))} onChange={onSort} label="Sort" align="end" long
          buttonClassName={cx(LIST_PICK, '!w-auto shrink-0')}
        >
          {() => (
            <>
              <ArrowDownUp aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint @[40rem]:hidden" />
              <span className="whitespace-nowrap @[40rem]:hidden">{SORT[sort][1]}</span><span className="hidden whitespace-nowrap @[40rem]:inline">{SORT[sort][0]}</span>
              <PickChevron className={ROOMY} />
            </>
          )}
        </FieldSelect>
        <FiltersButton picked={picked} label={picked ? `Filters (${picked} on)` : 'Filters'} onClick={onFilters} />
        <IconButton bordered label="Select several titles" aria-pressed={selecting} disabled={!onSelect} onClick={onSelect} className={cx(LIST_ICON, 'shrink-0 disabled:opacity-50 aria-pressed:bg-accent-50 aria-pressed:text-accent-700')}><ListChecks aria-hidden /></IconButton>
      </div>
    </div>
  )
}
