import { useMemo, useRef, useState } from 'react'
import { CalendarClock, Clapperboard, Clock, Repeat, Tv } from 'lucide-react'
import { FailedRead } from '../../../../shared/components/FailedRead'
import { AnimatedNumber, EmptyState, Skeleton, StatTile } from '../../../../shared/ui'
import { useYearReview } from '../../hooks/useYearReview'
import { useMovies } from '../../hooks/useMovies'
import { useTVSeries } from '../../hooks/useTVSeries'
import { bucketCounts, libraryItems } from '../../libraryModel'
import type { OpenMediaDetail } from '../../types'
import { YearDrillList } from '../YearDrillList'
import { useMotion } from '../../../../shared/hooks/useMotion'
import { drillRows, hours, type Drill } from './statsDrill'
import { ColumnBars, HabitsCard, LibraryNowCard, RankBars, RatingsCard, StatsCard } from './StatsParts'
import { TabTrack } from '../../../../shared/components/TabTrack'
import { num } from '../../../../shared/utils/number'
import { useTodayStr } from '../../../../shared/hooks/useToday'

type Period = number | 'all'
// Month names as chart labels only — the owner's exception to the date rule
// (the year is already picked, so no year here). Longest first; the chart
// shows the longest that fits its own width.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthLabels = (m: number) => [MONTHS[m - 1], MONTHS[m - 1].slice(0, 3)]
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

/**
 * Stats: all time or one year, from your real watch rows — time, films,
 * episodes, rewatches, when you watch, what you watch, how you rate, and the
 * library by status. Every tile, bar and row opens the titles it counts.
 */
export function MediaStatsView({ onOpenDetail }: { onOpenDetail: OpenMediaDetail }) {
  const [period, setPeriod] = useState<Period>('all')
  const [drill, setDrill] = useState<Drill>({ kind: 'all' })
  const { loading, error, years, review: r, unknown } = useYearReview(period)
  const list = useMemo(() => drillRows(r, drill), [r, drill])
  // The titles stand at the page's end: a tile's or a bar's tap brings them into sight (on a phone it changed them unseen).
  const titles = useRef<HTMLDivElement>(null)
  const motion = useMotion()
  function show(next: Drill) {
    setDrill(next)
    const box = titles.current?.getBoundingClientRect()
    if (box && (box.top < 0 || box.top > window.innerHeight - 240)) titles.current?.scrollIntoView({ block: 'start', behavior: motion ? 'smooth' : 'auto' })
  }
  const { data: movieEntries = [] } = useMovies()
  const { data: tvEntries = [] } = useTVSeries()
  const today = useTodayStr()
  const library = useMemo(() => {
    return [
      { label: 'Movies', counts: bucketCounts(libraryItems('movies', movieEntries, tvEntries, today)) },
      { label: 'TV', counts: bucketCounts(libraryItems('tv', movieEntries, tvEntries, today)) },
    ]
  }, [movieEntries, tvEntries, today])

  if (loading) return <Skeleton className="h-64 w-full" />
  if (error) return <FailedRead what="your stats" error={error} where="Media → Stats" />
  if (r.minutes === 0 && years.length === 0) return <EmptyState icon={<Clapperboard />} title="Nothing watched yet" description="Titles you mark watched (or that come from Trakt) show up here." bordered />

  const pick = (p: Period) => { setPeriod(p); setDrill({ kind: 'all' }) }
  const allTime = r.year == null
  const days = Math.round(r.minutes / 60 / 24)
  const genres = r.genres.map(g => ({ key: g.name, label: g.name, value: g.minutes, display: hours(g.minutes), sub: plural(g.movies.length + g.shows.length, 'title') }))
  const shows = r.shows.slice(0, 6).map(s => ({ key: String(s.show.tmdbId), label: s.show.title, value: s.minutes, display: hours(s.minutes), sub: plural(s.episodes.length, 'episode') }))

  return (
    <section className="@container flex flex-col gap-3">
      <TabTrack role="tablist" aria-label="Period">
        <button type="button" role="tab" aria-selected={allTime} onClick={() => pick('all')} className="pill-tab press-feedback shrink-0">All time</button>
        {years.map(y => (
          <button key={y} type="button" role="tab" aria-selected={r.year === y} onClick={() => pick(y)} className="pill-tab press-feedback shrink-0 tabular-nums">{y}</button>
        ))}
      </TabTrack>

      <div className="grid grid-cols-2 gap-2 @[44rem]:grid-cols-4">
        <StatTile icon={<Clock />} label="Time watched" value={hours(r.minutes)} hint={days >= 1 ? `≈ ${plural(days, 'day')} of watching` : 'Runtime × plays'} onClick={() => show({ kind: 'all' })} />
        <StatTile icon={<Clapperboard />} label="Movies" value={r.movies.length} hint={r.moviePlays > r.movies.length ? plural(r.moviePlays, 'play') : 'Watched'} onClick={() => show({ kind: 'movies' })} />
        <StatTile icon={<Tv />} label="Episodes" value={<AnimatedNumber value={r.episodeCount} format={n => num(Math.round(n))} />} hint={`of ${plural(r.shows.length, 'show')}`} onClick={() => show({ kind: 'episodes' })} />
        <StatTile icon={<Repeat />} label="Rewatched" value={r.rewatches.length} hint="Watched more than once" onClick={() => show({ kind: 'rewatches' })} />
      </div>

      <StatsCard
        title={allTime ? 'Watch time by year' : `Watch time by month · ${r.year}`}
        note={allTime ? 'Tap a year to see that year.' : 'Tap a month to see what you watched.'}>
        {allTime
          ? <ColumnBars onPick={k => pick(Number(k))} bars={r.years.map(y => ({ key: String(y.year), label: String(y.year), value: y.minutes, title: `${y.year}: ${hours(y.minutes)} · ${plural(y.plays, 'play')}` }))} />
          : <ColumnBars onPick={k => show({ kind: 'month', month: Number(k) })} bars={r.months.map(m => ({ key: String(m.month), label: MONTHS[m.month - 1][0], labels: monthLabels(m.month), value: m.minutes, title: `${MONTHS[m.month - 1]}: ${hours(m.minutes)}`, active: drill.kind === 'month' && drill.month === m.month }))} />}
      </StatsCard>

      {/* Cards of different heights: column stacks (CSS columns), never a row grid. */}
      <div className="columns-1 gap-3 @[48rem]:columns-2 @[80rem]:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
        <StatsCard title="What you watch" note="Genres by watch time; a title can count in several.">
          <RankBars rows={genres} empty="No genres yet." onPick={k => show({ kind: 'genre', name: k })} />
        </StatsCard>
        <StatsCard title="Most-watched shows" note="By episode time in this period.">
          <RankBars rows={shows} empty="No episodes in this period." onPick={k => show({ kind: 'show', id: Number(k) })} />
        </StatsCard>
        <HabitsCard r={r} onWeekday={day => show({ kind: 'weekday', day })} />
        <RatingsCard ratings={r.ratings} />
        {allTime && <LibraryNowCard rows={library} />}
      </div>

      <div ref={titles} className="scroll-mt-3"><YearDrillList heading={list.heading} rows={list.rows} onOpenDetail={onOpenDetail} /></div>
      <p className="flex flex-wrap items-center gap-x-2 text-micro text-fg-muted">
        <CalendarClock aria-hidden className="h-3.5 w-3.5" />
        Time = runtime × plays (100 min for a film, 40 for an episode when TMDB has no runtime). Every watch is a play on its own date — a film seen in 2018 and again this year counts in both years.
        {allTime && unknown > 0 && <button type="button" className="font-semibold text-accent-600" onClick={() => show({ kind: 'undated' })}>{plural(unknown, 'play')} with an unknown date count here but in no year →</button>}
        {!allTime && unknown > 0 && ` ${plural(unknown, 'play')} with an unknown date are in All time only.`}
      </p>
    </section>
  )
}
