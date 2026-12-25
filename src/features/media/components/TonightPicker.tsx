import { useState } from 'react'
import { Film, Shuffle, Tv } from 'lucide-react'
import { Button, IconButton, SegmentedControl, Skeleton, Truncate } from '../../../shared/ui'
import { JUSTWATCH_CREDIT } from '../../../integrations/tmdb/client'
import { Poster } from '../../../integrations/tmdb/Poster'
import { pickRandom } from '../../../shared/list/pickRandom'
import { haptic } from '../../../shared/utils/haptics'
import {
  useTrendingMovies, useTrendingTV,
  usePopularMovies, usePopularTV, useShortTitles,
} from '../hooks/useTMDB'
import { useWatchServices } from '../hooks/useWatchServices'
import { ON_MINE } from '../libraryFilters'
import { useMediaPrefs } from '../mediaPrefsStore'
import { useTraktListItems, useTraktLists } from '../trakt/useTraktExtras'
import { useTraktStatus } from '../trakt/useTrakt'
import type { MediaType, UserMovieEntry, UserTVEntry, OpenMediaDetail } from '../types'
import { ServicesPicker } from './DiscoverFilters'
import { Select } from '../../../shared/components/Select'

type Source = 'mylist' | 'trending' | 'popular' | 'list'

const LENGTHS: { value: 0 | 90 | 120; label: string }[] = [
  { value: 0, label: 'Any length' }, { value: 90, label: '≤ 90 min' }, { value: 120, label: '≤ 2 h' },
]

const CHIP = 'chip press-feedback aria-pressed:bg-accent-50 aria-pressed:text-accent-700'

interface Candidate {
  id:          number
  title:       string
  poster_path: string | null
  kind:        'movie' | 'tv'
  status?:     string
}

export interface TonightPickerProps {
  movieEntries: UserMovieEntry[]
  tvEntries:    UserTVEntry[]
  onOpenDetail: OpenMediaDetail
}

function PickRow({ type, none, pick, shaking, onRoll, onOpenDetail }: {
  type:         MediaType
  /** Why there is nothing to pick from, in words. */
  none:         string | null
  pick:         Candidate | null
  shaking:      boolean
  onRoll:       () => void
  onOpenDetail: OpenMediaDetail
}) {
  if (pick) {
    return (
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => { haptic('light'); onOpenDetail(pick.id, type) }}
          aria-label={`Open ${pick.title}`}
          className={`press-feedback shrink-0 rounded-md ${shaking ? 'animate-[wiggle_0.3s_ease-in-out]' : ''}`}
        >
          <Poster data-popup-origin="" path={pick.poster_path} size="w92" className="h-[54px] w-9 rounded-md" />
        </button>
        <div className="min-w-0 flex-1">
          <Truncate as="p" className="text-body font-semibold text-fg">{pick.title}</Truncate>
          {pick.status && <p className="text-meta capitalize text-fg-muted">{pick.status}</p>}
        </div>
        <Button size="sm" variant="primary" onClick={() => { haptic('light'); onOpenDetail(pick.id, type) }}>View</Button>
        <IconButton label="Pick another" bordered onClick={() => { haptic('light'); onRoll() }}>
          <Shuffle />
        </IconButton>
      </div>
    )
  }

  if (none) return <p className="flex min-h-[44px] items-center justify-center rounded-row border border-dashed border-line px-3 text-center text-body text-fg-muted">{none}</p>

  return (
    <button
      type="button"
      onClick={() => { haptic('light'); onRoll() }}
      className="press-feedback flex min-h-[44px] w-full items-center justify-center gap-2 rounded-row border border-dashed border-line-strong text-body font-medium text-fg-2 transition-colors hover:border-accent-500 hover:text-accent-600"
    >
      {type === 'movie' ? <Film aria-hidden className="h-4 w-4" /> : <Tv aria-hidden className="h-4 w-4" />}
      {type === 'movie' ? 'Random movie' : 'Random series'}
    </button>
  )
}

/** What to watch? itself (WhatToWatchButton opens it): a source (your list, trending, popular, a Trakt list), a length limit, one random movie and one series. */
export function TonightPicker({ movieEntries, tvEntries, onOpenDetail }: TonightPickerProps) {
  const [source,     setSource]     = useState<Source>('mylist')
  const [moviePick,  setMoviePick]  = useState<Candidate | null>(null)
  const [tvPick,     setTvPick]     = useState<Candidate | null>(null)
  const [shaking,    setShaking]    = useState<'movie' | 'tv' | null>(null)

  const { tonightMax: max, setTonightMax, tonightMine, setTonightMine, services } = useMediaPrefs()
  // "My services" is for the owner's own list: the daily check knows where those titles stream, not any other's.
  const [picking, setPicking] = useState(false)
  const mine = source === 'mylist' && tonightMine && services.length > 0 && !picking
  const watch = { movie: useWatchServices('movie', mine), tv: useWatchServices('tv', mine) }
  const known = watch.movie.byId && watch.tv.byId
  const unread = mine && (watch.movie.isError || watch.movie.mineFailed || watch.tv.mineFailed)
  const forget = () => { setMoviePick(null); setTvPick(null) }
  const toggleMine = () => {
    forget()
    // None picked yet: the services are asked for here, with Discover's own picker.
    if (picking || services.length === 0) { setPicking(!picking); setTonightMine(services.length > 0) }
    else setTonightMine(!tonightMine)
  }
  const { data: trakt } = useTraktStatus()
  const lists = useTraktLists(source === 'list')
  const [listId, setListId] = useState<number | null>(null)
  const activeList = listId ?? lists.data?.[0]?.id ?? null
  const listItems = useTraktListItems(source === 'list' ? activeList : null)

  // TMDB pools load only when that source is picked (My list needs none).
  // With a length limit the TMDB sources become "popular / most voted titles
  // no longer than N minutes" (TMDB discover with_runtime).
  const pooled = source === 'trending' || source === 'popular'
  const { data: trendMovies  = [] } = useTrendingMovies('week', source === 'trending' && !max)
  const { data: trendTV      = [] } = useTrendingTV('week', source === 'trending' && !max)
  const { data: popMovies    = [] } = usePopularMovies(source === 'popular' && !max)
  const { data: popTV        = [] } = usePopularTV(source === 'popular' && !max)
  const sort = source === 'trending' ? 'popularity.desc' : 'vote_count.desc'
  const { data: shortMovies  = [] } = useShortTitles('movie', max, sort, pooled && max > 0)
  const { data: shortTV      = [] } = useShortTitles('tv', max, sort, pooled && max > 0)

  const fits = (min: number | null | undefined) => !max || (!!min && min <= max)
  /** Wishlist and watching, no longer than the limit. */
  function ownList(type: MediaType): Candidate[] {
    if (type === 'movie') {
      return movieEntries
        .filter(e => (e.status === 'wishlist' || e.status === 'watching') && fits(e.movie.runtime))
        .map(e => ({
          id:          e.movie.tmdb_id,
          title:       e.movie.title,
          poster_path: e.movie.poster_path,
          kind:        'movie' as const,
          status:      e.status,
        }))
    }
    return tvEntries
      .filter(e => ['wishlist', 'watching', 'paused'].includes(e.status) && fits(e.tv_series.episode_run_time))
      .map(e => ({
        id:          e.tv_series.tmdb_id,
        title:       e.tv_series.title,
        poster_path: e.tv_series.poster_path,
        kind:        'tv' as const,
        status:      e.status,
      }))
  }

  /** The own list's titles whose services nobody has looked up yet: counted in words, not taken for "nowhere". */
  const unchecked = mine && known ? (['movie', 'tv'] as const).reduce((n, t) => n + ownList(t).filter(c => watch[t].byId?.get(c.id) == null).length, 0) : 0
  const poolOf = (type: MediaType) => (mine ? ownList(type).filter(c => watch[type].byId?.get(c.id)?.[0] === ON_MINE) : buildPool(type))
  function noneOf(type: MediaType): string | null {
    if (source !== 'mylist' || movieEntries.length + tvEntries.length === 0 || poolOf(type).length > 0) return null
    const what = type === 'movie' ? 'movie' : 'series'
    if (!mine && !max) return `No ${what} on your list`
    return [`No ${what} left`, mine && 'on your services', max > 0 && `within ${max === 90 ? '90 min' : '2 h'}`].filter(Boolean).join(' ')
  }

  function buildPool(type: 'movie' | 'tv'): Candidate[] {
    if (source === 'list') {
      const runtimes = new Map<string, number | null>([
        ...movieEntries.map(e => [`movie:${e.movie.tmdb_id}`, e.movie.runtime] as const),
        ...tvEntries.map(e => [`tv:${e.tv_series.tmdb_id}`, e.tv_series.episode_run_time] as const),
      ])
      return (listItems.data ?? [])
        .filter(i => i.tmdb && (i.type === 'show' ? 'tv' : 'movie') === type)
        .filter(i => { const r = runtimes.get(`${type}:${i.tmdb}`); return r === undefined || fits(r) })
        .map(i => ({ id: i.tmdb!, title: i.title, poster_path: i.posterPath, kind: type }))
    }
    if (source === 'mylist') return ownList(type)

    const raw = max > 0
      ? (type === 'movie' ? shortMovies : shortTV)
      : source === 'trending'
        ? (type === 'movie' ? trendMovies : trendTV)
        : (type === 'movie' ? popMovies   : popTV)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (raw as any[]).map(m => ({
      id:          m.id,
      title:       (m.title ?? m.name ?? '') as string,
      poster_path: m.poster_path as string | null,
      kind:        type,
    }))
  }

  function roll(type: 'movie' | 'tv') {
    const prev = type === 'movie' ? moviePick : tvPick
    const pick = pickRandom(poolOf(type), c => c.id, prev?.id)
    if (!pick) return
    setShaking(type)
    setTimeout(() => setShaking(null), 400)
    if (type === 'movie') setMoviePick(pick)
    else                  setTvPick(pick)
  }

  return (
    <div>
      <SegmentedControl<Source>
        value={source}
        onChange={s => { haptic('light'); setSource(s); setPicking(false); forget() }}
        size="sm"
        fullWidth
        options={[
          { value: 'mylist', label: 'My list' },
          { value: 'trending', label: 'Trending' },
          { value: 'popular', label: 'Popular' },
          ...(trakt?.connected ? [{ value: 'list' as const, label: 'A list' }] : []),
        ]}
      />
      {source === 'list' && (
        <Select
          aria-label="List to pick from"
          className="input mt-2 w-full max-w-md"
          value={activeList ?? ''}
          onChange={e => { setListId(Number(e.target.value)); forget() }}
        >
          {(lists.data ?? []).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          {lists.data?.length === 0 && <option value="">No lists yet — make one (e.g. “Watch together”) in Lists</option>}
        </Select>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        {LENGTHS.map(l => (
          <button key={l.value} type="button" aria-pressed={max === l.value}
            onClick={() => { setTonightMax(l.value); forget() }} className={CHIP}>
            {l.label}
          </button>
        ))}
        {source === 'mylist' && (
          <button type="button" aria-pressed={mine || picking} title="My services — only titles on the services you pay for"
            onClick={toggleMine} className={CHIP}>
            My services
          </button>
        )}
      </div>
      {picking ? (
        <div className="mt-3"><ServicesPicker type="movie" onDone={() => { setPicking(false); setTonightMine(true) }} /></div>
      ) : unread ? (
        <p role="alert" className="mt-3 text-body text-fg-muted">Your services couldn't be read. <button type="button" onClick={() => { watch.movie.retry(); watch.tv.retry() }} className="font-semibold text-accent-600">Try again</button></p>
      ) : mine && !known ? (
        <div aria-busy="true" className="mt-3 space-y-2"><Skeleton className="h-11 w-full" /><Skeleton className="h-11 w-full" /></div>
      ) : (
        <div className="mt-3 space-y-2">
          <PickRow type="movie" none={noneOf('movie')} pick={moviePick} shaking={shaking === 'movie'} onRoll={() => roll('movie')} onOpenDetail={onOpenDetail} />
          <PickRow type="tv" none={noneOf('tv')} pick={tvPick} shaking={shaking === 'tv'} onRoll={() => roll('tv')} onOpenDetail={onOpenDetail} />
          {mine && <p className="text-meta tabular-nums text-fg-muted">{unchecked > 0 && `${unchecked} not checked yet · `}{JUSTWATCH_CREDIT}</p>}
        </div>
      )}
    </div>
  )
}
