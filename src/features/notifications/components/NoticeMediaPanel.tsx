import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Play } from 'lucide-react'
import { Button, MetaLine, SectionLabel, Skeleton, Truncate, cx } from '../../../shared/ui'
import { ErrorBoundary } from '../../../shared/components/ErrorBoundary'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import { useMovieFull, useTVFull } from '../../media/hooks/useTMDB'
import { useMovieEntryByTmdb } from '../../media/hooks/useMovies'
import { useTVEntryByTmdb } from '../../media/hooks/useTVSeries'
import { TrailerFrame } from '../../media/components/TrailerFrame'
import { PlanThingButton } from '../../items/components/LinkedPlanChips'
import {
  WATCH_WAYS, cinemaStatus, cinemaWords, isTmdbId, newestTrailer, nextEpisodeToAir, nextEpisodeWords, pricesNote, titleBasics, tmdbWatchUrl, whereToWatch,
  type TitleType, type WhereToWatch,
} from '../../media/titleFacts'
import { noticeNews } from '../noticeMedia'
import type { Notice } from '../api/notificationsApi'

// A film or TV notice opened in the notification center (owner, 21.12.2026: "Also notifications like xxx is not streaming
// in norway it says; where? is it on cinema? anyhting new on cinema? those should show more info when clicked (takes me
// to notification center) and in notification center it self."). Under its row, in every mode of the one list
// (NotificationList), loaded with the first such row that opens (lazyPart). Four parts, the owner's four picks:
//   · the title's basics — poster, year, rating, a short summary, Open (the title popup) and Plan (usePlanThis);
//   · what's new — what the notice says changed, a show's next episode, the newest trailer (played here);
//   · a film's Norwegian cinema status (titleFacts.cinemaStatus);
//   · where to watch it in Norway — subscription, free, rent and buy, each service linking to TMDB's watch page for the
//     title (JustWatch's links to each service), credited to JustWatch; TMDB gives no prices.
// Its TMDB data is the title popup's own cached read (useMovieFull / useTVFull, the browser's existing TMDB path), asked
// for only once the row opens. TMDB's answer is input: every field goes through titleFacts' checks, and the panel sits in
// an ErrorBoundary so an answer of another shape breaks only this panel.

/** When the panel closes or its list goes away (its row collapses, the page or drop-down is left, the tab changes): the
 *  row reads it then (21.12.2026: opening keeps the row in place while it is read). Once per panel; a panel of the same
 *  notice mounted again at once (React's development double mount, a row moved in one render) is not a leave. */
const leaving = new Map<string, number>()
function useLeave(id: string, onLeave: () => void) {
  const latest = useRef(onLeave)
  useEffect(() => { latest.current = onLeave })
  useEffect(() => {
    const pending = leaving.get(id)
    if (pending !== undefined) { window.clearTimeout(pending); leaving.delete(id) }
    return () => {
      leaving.set(id, window.setTimeout(() => { leaving.delete(id); latest.current() }, 0))
    }
  }, [id])
}

export function NoticeMediaPanel({ n, today, onLeave, onOpen }: {
  n: Notice
  today: string
  /** The panel closed (the row reads the notice). */
  onLeave: () => void
  /** Open the title's popup (the row's one opener, useOpenNoticeTitle). */
  onOpen: () => void
}) {
  useLeave(n.id, onLeave)
  return (
    <div className="@container mx-2 mb-2 rounded-row bg-surface-2 p-3" data-testid="notice-media-panel">
      <ErrorBoundary label="Film and TV details" action="notice_media_panel">
        <PanelBody n={n} today={today} onOpen={onOpen} />
      </ErrorBoundary>
    </div>
  )
}

function PanelBody({ n, today, onOpen }: { n: Notice; today: string; onOpen: () => void }) {
  const id = isTmdbId(n.subject_tmdb) ? n.subject_tmdb : null
  const type: TitleType = n.subject_media === 'tv' ? 'tv' : 'movie'
  const movieQ = useMovieFull(id !== null && type === 'movie' ? id : null)
  const tvQ = useTVFull(id !== null && type === 'tv' ? id : null)
  const q = type === 'movie' ? movieQ : tvQ
  const raw: unknown = q.data
  const news = noticeNews(n, today)

  if (id === null) {
    return (
      <div className="flex flex-col gap-1">
        {news && <p className="text-meta text-fg-2">{news}</p>}
        <p className="text-meta text-fg-muted">The title’s details aren’t available: it is not in the library any more.</p>
      </div>
    )
  }
  if (q.isError) {
    return (
      <div className="flex flex-col gap-1">
        {news && <p className="text-meta text-fg-2">{news}</p>}
        <p role="alert" className="flex flex-wrap items-center gap-x-2 text-meta text-fg-muted">
          The title’s details could not be read.
          <Button size="sm" variant="ghost" tip="Try again: read the title’s details from TMDB" onClick={() => void q.refetch()}>Try again</Button>
        </p>
      </div>
    )
  }
  if (q.isLoading || raw === undefined) return <PanelSkeleton movie={type === 'movie'} />
  return <PanelFacts n={n} id={id} type={type} raw={raw} today={today} news={news} onOpen={onOpen} />
}

function PanelFacts({ n, id, type, raw, today, news, onOpen }: {
  n: Notice; id: number; type: TitleType; raw: unknown; today: string; news: string; onOpen: () => void
}) {
  const [playing, setPlaying] = useState(false)
  // Once its facts are in, the opened row (with its panel) is brought into view if it isn't — the bell's list and a
  // row near the screen's end open below the fold; a panel taller than the screen shows its top.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { top.current?.closest('li')?.scrollIntoView({ block: 'nearest' }) }, [])
  const basics = titleBasics(raw, type)
  const watch = whereToWatch(raw)
  const onServices = watch.groups.length > 0
  const cinema = type === 'movie' ? cinemaStatus(raw, today, onServices) : null
  const trailer = newestTrailer(raw)
  const next = type === 'tv' ? nextEpisodeToAir(raw) : null
  const name = basics.name ?? n.subject ?? (type === 'movie' ? 'This film' : 'This show')
  const movieEntry = useMovieEntryByTmdb(id, type === 'movie').data
  const tvEntry = useTVEntryByTmdb(id, type === 'tv').data
  // A season's start day, when it is still to come, is the plan's day.
  const planDay = (n.kind === 'season_premiere' || n.kind === 'season_announced') && n.due_on && n.due_on >= today ? n.due_on : undefined

  return (
    <div ref={top} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 gap-3">
        {basics.posterPath && <Poster path={basics.posterPath} />}
        <div className="min-w-0 flex-1">
          <Truncate lines={2} as="p" className="text-body font-semibold text-fg">{name}</Truncate>
          <MetaLine className="text-meta tabular-nums text-fg-muted"
            items={[basics.year, type === 'movie' ? 'Film' : 'Series', basics.rating !== null && `★ ${basics.rating.toFixed(1)}/10`]} />
          {basics.overview && <Truncate lines={3} as="p" reveal="more" className="mt-1 text-meta text-fg-2">{basics.overview}</Truncate>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Button size="sm" icon={<Clapperboard aria-hidden />} tip={`Open: ${type === 'movie' ? 'the film’s' : 'the show’s'} page (library, rating, episodes)`} onClick={onOpen}>
              Open
            </Button>
            {type === 'movie'
              ? <PlanThingButton thing={{ kind: 'movie', id: movieEntry?.id ?? null, title: name, runtimeMinutes: basics.runtime }} tip="Plan: watch it on a day" />
              : <PlanThingButton thing={{ kind: 'tv', id: tvEntry?.id ?? null, show: name, ...(planDay ? { date: planDay } : {}) }} tip="Plan: watch it on a day" />}
          </div>
        </div>
      </div>

      {/* Side by side where the panel is wide enough (the page on a laptop); one column on a phone and in the bell. */}
      <div className="grid min-w-0 gap-3 @[36rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @[36rem]:gap-x-5">
        <div className="flex min-w-0 flex-col gap-3">
          <section className="flex flex-col gap-1">
            <SectionLabel>What’s new</SectionLabel>
            {news && <p className="text-meta text-fg-2">{news}</p>}
            {next && <p className="text-meta text-fg-2">Next episode {nextEpisodeWords(next)}</p>}
            {trailer ? (
              <div className="flex min-w-0 items-center gap-2">
                <Button size="sm" variant="ghost" icon={<Play aria-hidden />} className="-ml-2 shrink-0 text-accent-600" aria-pressed={playing}
                  tip="Trailer: play it here" onClick={() => setPlaying(p => !p)}>
                  Trailer
                </Button>
                {trailer.name && <Truncate className="min-w-0 text-meta text-fg-muted">{trailer.name}</Truncate>}
              </div>
            ) : <p className="text-meta text-fg-muted">No trailer yet</p>}
          </section>

          {cinema && cinema.state !== 'unknown' && (
            <section className="flex flex-col gap-1">
              <SectionLabel>Cinema in Norway</SectionLabel>
              <p data-state={cinema.state} className={cx('text-meta', cinema.state === 'now' || cinema.state === 'upcoming' ? 'font-medium text-fg' : 'text-fg-2')}>
                {cinemaWords(cinema)}
              </p>
            </section>
          )}
        </div>

        <WhereToWatchPart watch={watch} url={tmdbWatchUrl(type, id)} />
      </div>

      {/* The trailer plays at the panel's full width, under its parts. */}
      {trailer && playing && <TrailerFrame videoKey={trailer.key} onClose={() => setPlaying(false)} />}
    </div>
  )
}

function Poster({ path }: { path: string }) {
  const [gone, setGone] = useState(false)
  if (gone) return null
  return (
    <img src={posterUrl(path, 'w154')} alt="" loading="lazy" decoding="async" onError={() => setGone(true)}
      className="h-[5.25rem] w-14 shrink-0 rounded-control bg-surface object-cover" />
  )
}

/** Where to watch it in Norway, grouped (subscription, free, rent, buy), each service linking to TMDB's watch page for
 *  the title (built from its id, titleFacts.tmdbWatchUrl), credited to JustWatch. */
function WhereToWatchPart({ watch, url }: { watch: WhereToWatch; url: string | null }) {
  if (!watch.answered) return null
  const prices = pricesNote(watch)
  return (
    <section className="flex flex-col gap-1.5">
      <SectionLabel>Where to watch in Norway</SectionLabel>
      {watch.groups.length === 0 ? <p className="text-meta text-fg-2">Not streaming in Norway yet</p> : (
        <ul className="flex flex-col gap-1.5">
          {watch.groups.map(g => (
            <li key={g.way} className="flex min-w-0 items-start gap-2">
              <span className="w-[5.75rem] shrink-0 pt-0.5 text-meta text-fg-muted">{WATCH_WAYS.find(w => w.way === g.way)?.label}</span>
              <span className="flex min-w-0 flex-1 flex-wrap gap-1">
                {g.services.map(s => (
                  <ServiceChip key={s.id} name={s.name} logoPath={s.logoPath} url={url} />
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-micro text-fg-faint">{prices && `${prices} · `}{JUSTWATCH_CREDIT}</p>
    </section>
  )
}

function ServiceChip({ name, logoPath, url }: { name: string; logoPath: string | null; url: string | null }) {
  const body = (
    <>
      {logoPath && <img src={posterUrl(logoPath, 'w92')} alt="" loading="lazy" decoding="async" className="-ml-1 h-4 w-4 shrink-0 rounded-sm object-cover" />}
      <Truncate className="min-w-0">{name}</Truncate>
    </>
  )
  if (!url) return <span className="chip py-0.5">{body}</span>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
      title={`${name}: where to watch it in Norway (TMDB’s page, with JustWatch’s links; opens a new tab)`}
      className="chip py-0.5 transition-colors hover:border-line-strong hover:text-fg">
      {body}
    </a>
  )
}

/** The loaded panel's geometry: the basics beside the poster, then two short parts. */
function PanelSkeleton({ movie }: { movie: boolean }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <div className="flex gap-3">
        <Skeleton className="h-[5.25rem] w-14 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
        </div>
      </div>
      <Skeleton className="h-10 w-full" />
      {movie && <Skeleton className="h-8 w-full" />}
      <Skeleton className="h-12 w-full" />
    </div>
  )
}
