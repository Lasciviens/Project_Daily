import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Play } from 'lucide-react'
import { Button, MetaLine, SectionLabel, Skeleton, Truncate } from '../../../shared/ui'
import { ErrorBoundary } from '../../../shared/components/ErrorBoundary'
import { useMotion } from '../../../shared/hooks/useMotion'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import { useMovieFull, useTVFull } from '../../media/hooks/useTMDB'
import { useMovieEntryByTmdb } from '../../media/hooks/useMovies'
import { useTVEntryByTmdb } from '../../media/hooks/useTVSeries'
import { TrailerFrame } from '../../media/components/TrailerFrame'
import { TitleWatchFacts } from '../../media/components/TitleWatchFacts'
import { PlanThingButton } from '../../items/components/LinkedPlanChips'
import { isTmdbId, newestTrailer, nextEpisodeToAir, nextEpisodeWords, titleBasics, whereToWatch, type TitleType } from '../../media/titleFacts'
import type { Notice } from '../api/notificationsApi'

// A film or TV notice opened in the notification center (owner, 21.12.2026: "Also notifications like xxx is not streaming
// in norway it says; where? is it on cinema? anyhting new on cinema? those should show more info when clicked (takes me
// to notification center) and in notification center it self."). Under its row, in every mode of the one list
// (NotificationList), loaded with the first such row that opens (lazyPart). The four options the owner picked:
//   · the title's basics — poster, year, rating, a short summary, Open (the title popup) and Plan (usePlanThis);
//   · what's new — a show's next episode and the newest trailer (played here); the row above says what changed;
//   · a film's Norwegian cinema status and where to watch it — TitleWatchFacts, the one answer the title popup shows too
//     (TMDB's API gives no per-service links and no prices; one link to TMDB's watch page; credited to JustWatch).
// Its TMDB data is the title popup's own cached read (useMovieFull / useTVFull, the browser's existing TMDB path), asked
// for only once the row opens. TMDB's answer is input: every field goes through titleFacts' checks, and the panel sits in
// an ErrorBoundary so an answer of another shape breaks only this panel. The panel reads nothing itself: its row reads
// the notice once its list is left (NotificationList's NoticeRow).

export function NoticeMediaPanel({ n, today, onOpen }: {
  n: Notice
  today: string
  /** Open the title's popup (the row's one opener, useOpenNoticeTitle). */
  onOpen: () => void
}) {
  return (
    <div className="@container mx-2 mb-2 rounded-row bg-surface-2 p-3" data-testid="notice-media-panel">
      <ErrorBoundary label="Film and TV details" action="notice_media_panel">
        <PanelBody n={n} today={today} onOpen={onOpen} />
      </ErrorBoundary>
    </div>
  )
}

/** A streaming notice's own words are JustWatch's data: while its panel is open the row's credit gives way to the
 *  panel's (one credit on screen), so the panel says it in every state. */
const Credit = () => <p className="text-micro text-fg-faint">{JUSTWATCH_CREDIT}</p>

function PanelBody({ n, today, onOpen }: { n: Notice; today: string; onOpen: () => void }) {
  const id = isTmdbId(n.subject_tmdb) ? n.subject_tmdb : null
  const type: TitleType = n.subject_media === 'tv' ? 'tv' : 'movie'
  const movieQ = useMovieFull(id !== null && type === 'movie' ? id : null)
  const tvQ = useTVFull(id !== null && type === 'tv' ? id : null)
  const q = type === 'movie' ? movieQ : tvQ
  const raw: unknown = q.data
  const credit = n.kind === 'streaming_arrival'

  if (id === null) {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-meta text-fg-muted">The title’s details aren’t available.</p>
        {credit && <Credit />}
      </div>
    )
  }
  if (q.isError) {
    return (
      <div className="flex flex-col gap-1">
        <p role="alert" className="flex flex-wrap items-center gap-x-2 text-meta text-fg-muted">
          The title’s details could not be read.
          <Button size="sm" variant="ghost" tip="Try again: read the title’s details from TMDB" onClick={() => void q.refetch()}>Try again</Button>
        </p>
        {credit && <Credit />}
      </div>
    )
  }
  if (q.isLoading || raw === undefined) return <PanelSkeleton movie={type === 'movie'} credit={credit} />
  return <PanelFacts n={n} id={id} type={type} raw={raw} today={today} credit={credit} onOpen={onOpen} />
}

function PanelFacts({ n, id, type, raw, today, credit, onOpen }: {
  n: Notice; id: number; type: TitleType; raw: unknown; today: string; credit: boolean; onOpen: () => void
}) {
  const motion = useMotion()
  const [playing, setPlaying] = useState(false)
  // Once its facts are in, the opened row (with its panel) is brought into view if it isn't — the bell's list and a
  // row near the screen's end open below the fold; a panel taller than the screen shows its top.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { top.current?.closest('li')?.scrollIntoView({ block: 'nearest' }) }, [])
  // A trailer that starts plays in sight (a phone with a long list of services).
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (playing) frame.current?.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' })
  }, [playing, motion])
  const basics = titleBasics(raw, type)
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

      {/* One column on a phone and in the bell: what's new, the trailer playing right under its row, then the cinema and
          where to watch. Where the panel is wide enough (the page on a laptop): what's new beside the cinema and where to
          watch, the trailer under both at the panel's width. */}
      <div className="grid min-w-0 gap-3 @[36rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @[36rem]:gap-x-5">
        <section className="flex min-w-0 flex-col gap-1 @[36rem]:col-start-1 @[36rem]:row-start-1">
          <SectionLabel>What’s new</SectionLabel>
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

        {trailer && playing && (
          <div ref={frame} className="min-w-0 @[36rem]:col-span-2 @[36rem]:row-start-2">
            <TrailerFrame videoKey={trailer.key} onClose={() => setPlaying(false)} />
          </div>
        )}

        <TitleWatchFacts raw={raw} type={type} id={id} today={today} className="@[36rem]:col-start-2 @[36rem]:row-start-1" />
      </div>
      {/* TMDB's answer without where to watch: the streaming notice's credit still shows (its row gave it way). */}
      {credit && !whereToWatch(raw).answered && <Credit />}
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

/** The loaded panel's geometry: the basics beside the poster, then two short parts. */
function PanelSkeleton({ movie, credit }: { movie: boolean; credit: boolean }) {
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
      {credit && <Credit />}
    </div>
  )
}
