import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ChevronLeft, Clapperboard, ListPlus } from 'lucide-react'
import { Button, EmptyState, SegmentedControl, Skeleton } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useCreateAutoList } from '../hooks/useAutoLists'
import { useFollows } from '../hooks/useFollows'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { usePerson } from '../hooks/usePeople'
import { libraryKey } from '../listModel'
import { ROLES, filmography, jobOf, openingRole, seenOf, sortTitles, type PersonSort, type PersonTitle, type Role } from '../people'
import { useTraktStatus } from '../trakt/useTrakt'
import type { MediaType, OpenMediaDetail } from '../types'
import { MediaTypeSwitch } from './MediaTypeSwitch'
import { PersonFace } from './PersonFace'
import { POSTER_COLUMNS, POSTER_GRID, PosterTile } from './PosterTile'

/** What a person's page shows and how far down it is: kept by the popup, so Back from a title finds it so. */
export interface PersonPlace { type: MediaType; role: Role; sort: PersonSort; top: number }
export type PersonPlaces = RefObject<Map<string, PersonPlace>>

const ROLE: Record<Role, string> = { acting: 'Acting', directing: 'Directing', writing: 'Writing' }

/** The popup's header on a person: their picture, name and what they are known for. */
export function PersonHero({ id, onBack }: { id: number; onBack?: () => void }) {
  const { data } = usePerson(id)
  const job = jobOf(data?.known_for_department)
  return (
    <div className="flex items-center gap-3 border-b border-line py-2.5 pl-2 pr-16">
      {onBack && (
        <button type="button" title="Back to the one before" onClick={onBack} className="-mr-2 flex min-h-[44px] shrink-0 items-center gap-1 rounded-control px-2 text-meta font-semibold text-fg hover:bg-surface-hover">
          <ChevronLeft aria-hidden className="h-4 w-4" /> Back
        </button>
      )}
      <span className={onBack ? '' : 'pl-2'}>{data ? <PersonFace path={data.profile_path} name={data.name} className="h-14 w-14 text-title" /> : <Skeleton rounded="rounded-full" className="h-14 w-14" />}</span>
      <div className="min-w-0">
        {data ? <h2 className="break-words text-title font-semibold leading-tight text-fg">{data.name}</h2> : <Skeleton className="h-4 w-36" />}
        {job && <p className="text-meta text-fg-muted">{job}</p>}
      </div>
    </div>
  )
}

/** All of a person's films and shows, with your status on each: by type, by role, best known or newest first. */
export function PersonPage({ id, places, place: at, onOpenDetail }: { id: number; places: PersonPlaces; place: string; onOpenDetail?: OpenMediaDetail }) {
  const { data, error, isError, refetch } = usePerson(id)
  const all = useMemo(() => filmography(data?.combined_credits), [data])
  const index = useLibraryIndex()
  const [kept] = useState(() => places.current.get(at))
  const [picked, setPicked] = useState<{ type: MediaType; role: Role } | null>(kept ?? null)
  const [sort, setSort] = useState<PersonSort>(kept?.sort ?? 'known')
  const { type, role } = picked ?? openingRole(all, data?.known_for_department)
  const titles = useMemo(() => sortTitles(all[type][role], sort), [all, type, role, sort])

  // Kept while it is open, read when Back shows it again; the grid is there at once, its answer is cached.
  const root = useRef<HTMLDivElement>(null)
  const now = useRef<PersonPlace>({ type, role, sort, top: kept?.top ?? 0 })
  useLayoutEffect(() => {
    now.current = { ...now.current, type, role, sort }
    if (data) places.current.set(at, now.current)
  }, [type, role, sort, data, places, at])
  useLayoutEffect(() => {
    const scroller = root.current?.parentElement
    if (!scroller) return
    scroller.scrollTop = kept?.top ?? 0
    const note = () => { now.current.top = scroller.scrollTop }
    scroller.addEventListener('scroll', note, { passive: true })
    return () => scroller.removeEventListener('scroll', note)
  }, [kept])

  const has = (t: MediaType) => ROLES.some(r => all[t][r].length > 0)
  const roles = ROLES.filter(r => all[type][r].length > 0)
  const count = (t: MediaType) => { const most = all[t][role].length || Math.max(...ROLES.map(r => all[t][r].length)); return most.toLocaleString('en-GB') }
  const setType = (t: MediaType) => setPicked({ type: t, role: all[t][role].length > 0 ? role : ROLES.reduce((best, r) => (all[t][r].length > all[t][best].length ? r : best)) })
  const seen = seenOf(titles, t => { const mine = index.get(libraryKey(t.type, t.tmdbId)); return mine?.bucket === 'completed' || !!mine?.watchedAt }, todayStr())

  return (
    <div ref={root} className="@container flex min-h-[50dvh] flex-col gap-3 p-4 sm:p-5">
      {isError ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-fg-2">Couldn't load this person from TMDB.</p>
          {error instanceof Error && <p className="text-meta text-fg-muted">{error.message}</p>}
          <Button size="sm" onClick={() => { void refetch() }}>Try again</Button>
        </div>
      ) : !data ? (
        <div role="status" aria-label="Loading" className={POSTER_COLUMNS}>{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} rounded="rounded-md" className="aspect-[2/3] w-full" />)}</div>
      ) : !has('movie') && !has('tv') ? (
        <EmptyState icon={<Clapperboard aria-hidden />} title="No films or shows" description="TMDB lists none for them." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {has('movie') && has('tv') && <MediaTypeSwitch value={type} onChange={setType} counts={{ movie: count('movie'), tv: count('tv') }} />}
            {roles.length > 1 && <SegmentedControl<Role> label="Role" fit value={role} onChange={r => setPicked({ type, role: r })} options={roles.map(r => ({ value: r, label: ROLE[r] }))} />}
            {type === 'movie' && role !== 'writing' && titles.length > 0 && <SaveList id={id} name={data.name} kind={role === 'acting' ? 'actor' : 'director'} />}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="text-body text-fg-2 tabular-nums">
              {seen.out > 0 && <>You've seen <strong className="font-semibold text-fg">{seen.seen}</strong> of {seen.out}</>}
              {seen.coming > 0 && <span className="text-fg-muted">{seen.out > 0 && ' · '}{seen.coming} to come</span>}
            </p>
            <span className="ml-auto"><SegmentedControl<PersonSort> label="Order" size="xs" value={sort} onChange={setSort} options={[{ value: 'known', label: 'Known', tip: 'Known best first' }, { value: 'new', label: 'New', tip: 'New ones first' }]} /></span>
          </div>
          <ul className={POSTER_GRID}>{titles.map(t => <PersonCover key={t.tmdbId} title={t} mine={index.get(libraryKey(t.type, t.tmdbId))} onOpen={onOpenDetail} />)}</ul>
        </>
      )}
    </div>
  )
}

function PersonCover({ title: t, mine, onOpen }: { title: PersonTitle; mine: ReturnType<ReturnType<typeof useLibraryIndex>['get']>; onOpen?: OpenMediaDetail }) {
  const coming = t.date == null || t.date > todayStr()
  return (
    <li className="min-w-0">
      <PosterTile
        posterPath={t.posterPath} title={t.title} language={t.language} bucket={mine?.bucket} rewatch={mine?.rewatch} rt={mine?.rt} favorite={mine?.favorite} cinema={mine?.cinema}
        meta={t.date == null ? 'TBA' : coming ? formatDate(t.date) : t.date.slice(0, 4)}
        bookmark={t.type === 'movie' ? { tmdbId: t.tmdbId, title: t.title, posterPath: t.posterPath, releaseDate: t.date } : null}
        onOpen={() => onOpen?.(t.tmdbId, t.type)}
      />
    </li>
  )
}

/** Their films as a Trakt list that fills itself (Lists' own, "Fill automatically" → person); gone once there is one. */
function SaveList({ id, name, kind }: { id: number; name: string; kind: 'actor' | 'director' }) {
  const { data: trakt } = useTraktStatus()
  const { data: follows = [], isSuccess } = useFollows()
  const create = useCreateAutoList()
  const follow = follows.find(f => f.kind === kind && f.tmdb_id === id) ?? null
  if (!trakt?.connected || !isSuccess || follow?.trakt_list_id) return null
  return (
    <Button size="sm" variant="ghost" className="ml-auto" icon={<ListPlus />} loading={create.isPending} onClick={() => create.mutate({ kind, tmdbId: id, name, follow })}
      tip={`Save list — ${name}'s films as a list on Trakt that fills itself`}>
      <span className="hidden @[40rem]:inline">Save list</span>
    </Button>
  )
}
