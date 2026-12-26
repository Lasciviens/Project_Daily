import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { withProgress } from '../../../shared/hooks/useMutationWithFeedback'
import { episodeAirDates, useSeasonDetails } from '../hooks/useTMDB'
import { useWatchedWhenPrompt } from '../hooks/useWatchedWhenPrompt'
import { offersSpread, resolveWatchedAt } from '../watchedWhen'
import type { SpreadMode } from '../spreadWatched'
import { useWatchedEpisodes, useMarkEpisodeWatched, useSetEpisodeDates, useUnmarkEpisodes } from '../hooks/useWatchedEpisodes'
import { useWatchesWaitForTrakt } from '../trakt/useTrakt'
import { useDeleteWatches, WAITS_FOR_TRAKT } from '../hooks/useWatches'
import { useWatchPick } from '../hooks/useWatchPick'
import type { WatchPickAnswer } from './WatchPickSheet'
import { ArrowRight, CalendarDays, CalendarPlus, CalendarRange, Check, History, Hourglass, ListChecks, RotateCcw, Undo2 } from 'lucide-react'
import { cx, Button, SectionLabel, Skeleton, TonePill, Truncate } from '../../../shared/ui'
import { DoneMark } from '../../../shared/ui/DoneMark'
import { usePlanThis } from '../../items/usePlanThis'
import type { TMDBTVFull, UserTVEntry, WatchedEpisode } from '../types'
import { formatDate } from '../../../shared/utils/dateFormat'
import { toast } from '../../../app/store'
import { useTraktPlayback } from '../trakt/useTraktExtras'
import { pausedEpisodes, seasonGaps } from '../episodeGaps'
import { useNextEpisode } from '../hooks/useNextEpisode'
import type { TitleScroll } from '../hooks/useTitleScroll'
import { rewatchOf } from '../rewatch'
import { laterSeason, openingOf, opensWhereYouWere, showPlace, type Opening, type ShowPlace } from '../showPlace'
import { allAiredWatched } from '../statusRules'
import { cacheWatches, doneInRound, editableWatches, firstWatch, firstWatchedWords, isPlaceholder, showFirstWatched, sortWatches, watchDate, watchFor, watchMark, type Watch } from '../watches'
import { SpreadWatchedSheet } from './SpreadWatchedSheet'
import { WatchesSheet } from './WatchesSheet'
import { WatchHistoryButton } from './WatchHistoryButton'
import { useTodayStr } from '../../../shared/hooks/useToday'

interface Props {
  tv:     TMDBTVFull
  entry:  UserTVEntry
  /** The page around it: where it was left, and the way to an episode. */
  scroll: TitleScroll
}

type EpisodeKey = { season: number; episode: number }

/** An episode's watches: the list (migration 149), else its plays at the one kept date. */
const watchesOf = (row: WatchedEpisode): Watch[] => row.watches ?? cacheWatches(row)

/**
 * A show's episodes, opened where the owner was (showPlace.ts): on the season of what comes next, with that episode brought
 * into view while it is being watched. Fixed once per opening — a mark, a refresh or another status later moves nothing —
 * and it waits for that answer rather than show season 1 first.
 */
export function EpisodesPanel({ tv, entry, scroll }: Props) {
  const seasons = (tv.seasons ?? []).filter(s => s.season_number > 0).map(s => s.season_number)
  const next = useNextEpisode(entry.id, tv.id, tv.number_of_episodes ?? null)
  const place = showPlace(next.data, seasons)
  const [opening, setOpening] = useState<Opening | null>(() => (scroll.kept?.season != null ? { season: scroll.kept.season, bring: false } : null))
  const asking = opensWhereYouWere(entry.status) && next.fetchStatus === 'fetching'
  if (!opening && !asking) setOpening(openingOf(entry.status, place, seasons))

  if (seasons.length === 0) return null
  if (!opening) return <div><SectionLabel className="mb-2">Episodes</SectionLabel><EpisodesSkeleton /></div>
  return <Episodes tv={tv} entry={entry} scroll={scroll} place={place} opening={opening} />
}

const EpisodesSkeleton = () => (
  <div className="space-y-1.5">
    {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} rounded="rounded-row" className="h-11 w-full" />)}
  </div>
)

function Episodes({ tv, entry, scroll, place, opening }: Props & { place: ShowPlace | null; opening: Opening }) {
  const TODAY = useTodayStr()
  const tvEntryId = entry.id
  const realSeasons = (tv.seasons ?? []).filter(s => s.season_number > 0)
  // Watching it again: progress follows the round (watches since it started).
  const again = rewatchOf(entry), rewatch = again?.startedAt ? { startedAt: again.startedAt } : null
  const following = entry.status === 'watching' || entry.status === 'paused'
  const [season,    setSeason]    = useState(opening.season)
  const [selected,  setSelected]  = useState<Set<number>>(new Set())
  const [marking,   setMarking]   = useState(false)
  // The Spread popup: the Spread button (a from–to range), or "Spread over
  // dates…" in the when-watched sheet for a fixed set of episodes. `pick`: the
  // watch Change dates moves (the latest unless the user chose).
  const [spread,    setSpread]    = useState<{ only?: EpisodeKey[]; mode: SpreadMode; pick?: WatchPickAnswer } | null>(null)
  // The watch list of one episode (this season).
  const [watchesFor, setWatchesFor] = useState<number | null>(null)

  const { data: seasonData, isLoading } = useSeasonDetails(tv.id, season)
  const { data: watched = [], isSuccess: watchedRead } = useWatchedEpisodes(tvEntryId)
  const markWatched                     = useMarkEpisodeWatched()
  const setDates                        = useSetEpisodeDates()
  const removeWatches                   = useDeleteWatches()
  const unmark                          = useUnmarkEpisodes()
  // Placeholders (149's backfill) wait for Trakt's dates until Trakt's whole history has been read.
  const traktWaits                  = useWatchesWaitForTrakt()
  const planThis                        = usePlanThis()
  const qc                              = useQueryClient()
  const { ask, askMany, dialog }        = useWatchedWhenPrompt()
  const pick$                           = useWatchPick()

  const watchedSet = new Set(watched.filter(w => w.season_number === season).map(w => w.episode_number))
  const watchedMap = new Map(watched.filter(w => w.season_number === season).map(w => [w.episode_number, w]))
  const rowOf = (r: EpisodeKey) => watched.find(w => w.season_number === r.season && w.episode_number === r.episode)
  // A rewatch round: an episode is done once it has a watch since the round started.
  const doneSet = rewatch ? doneInRound(watched, rewatch.startedAt) : null
  const belowRound = (r: EpisodeKey) => !!doneSet && !doneSet.has(`${r.season}x${r.episode}`)
  // What comes next, by the app's one rule; just marked, it is not next any more though the answer is still on its way.
  const isDone = (episode: number) => (rewatch ? !belowRound({ season, episode }) : watchedSet.has(episode))
  const nextHere = following && place && place.state !== 'done' && place.season === season && place.episode != null && !isDone(place.episode) ? place.episode : null
  const airedHere = (seasonData?.episodes ?? []).filter(e => !!e.air_date && e.air_date <= TODAY)
  const later = following ? laterSeason(place, season, airedHere.filter(e => isDone(e.episode_number)).length, airedHere.length) : null

  // Brings an episode into view: by itself once, as the page opens; from "Season 4" because that was asked.
  const list = useRef<HTMLDivElement>(null)
  const goTo = useRef(opening.bring && place?.episode != null ? { season: place.season, episode: place.episode, asked: false } : null)
  useLayoutEffect(() => {
    scroll.onSeason(season)
    const to = goTo.current
    if (!to || to.season !== season || !seasonData || !list.current) return
    goTo.current = null
    const row = list.current.querySelector<HTMLElement>(`[data-episode="${to.episode}"]`)
    if (row) scroll.bring(row, list.current, to.asked)
  }, [season, seasonData, scroll])
  // The open season's tab is one of those on screen, also the ninth (the tabs widen once "4/10" is known).
  const strip = useRef<HTMLDivElement>(null)
  const counted = watched.length > 0
  useLayoutEffect(() => {
    const row = strip.current, tab = row?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!row || !tab) return
    const from = tab.offsetLeft - row.offsetLeft, to = from + tab.offsetWidth
    if (from < row.scrollLeft || to > row.scrollLeft + row.clientWidth) row.scrollLeft = to - row.clientWidth
  }, [season, counted])
  function toLater(to: number) {
    goTo.current = place?.episode != null ? { season: to, episode: place.episode, asked: true } : null
    setSeason(to)
    setSelected(new Set())
  }
  // The watches a date change or a removal may act on (never a placeholder waiting for Trakt's dates).
  const editableOf = (row: WatchedEpisode) => (row.watches ? editableWatches(row.watches, traktWaits) : [])
  // Trakt's paused playbacks (the same read as Continue watching, one query
  // for every row): an unwatched episode stopped part-way says how far.
  const { data: playback } = useTraktPlayback()
  const pausedAt = pausedEpisodes(playback, tv.id, season)
  // Unwatched aired episodes before the last watched one in this season.
  const gaps = seasonGaps(seasonData?.episodes ?? [], watchedSet, TODAY)

  // Watched count per season — drives the Netflix-style progress on the
  // season tabs (n/total + a green fill bar); in a rewatch, the episodes at
  // the round.
  const watchedBySeason = new Map<number, number>()
  for (const w of watched) {
    if (belowRound({ season: w.season_number, episode: w.episode_number })) continue
    watchedBySeason.set(w.season_number, (watchedBySeason.get(w.season_number) ?? 0) + 1)
  }

  function toggleSelect(epNum: number) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(epNum)) next.delete(epNum)
      else next.add(epNum)
      return next
    })
  }

  // The selection split by what it holds: an episode already watched (here or
  // from Trakt) can't be "marked watched" again — that used to overwrite its
  // real date with today. It can be watched again (one more watch) or unmarked.
  const selectedWatched   = [...selected].filter(n => watchedSet.has(n))
  const selectedUnwatched = [...selected].filter(n => !watchedSet.has(n))
  // Not watched would remove their placeholders too: those wait for Trakt's dates.
  const selectedWaiting   = selectedWatched.filter(n => !!watchedMap.get(n)?.watches?.some(w => isPlaceholder(w, traktWaits)))

  async function runMarkRefs(episodes: EpisodeKey[], mode: 'watched' | 'again', loading: string, success: string) {
    if (episodes.length === 0) return
    setMarking(true)
    const ok = await withProgress(
      () => markWatched.mutateAsync({
        tvEntryId, episodes, watchedOn: TODAY,
        again: mode === 'again',
      }).then(() => true),
      { loading, success },
    )
    if (ok) setSelected(new Set())
    setMarking(false)
  }

  const watchedAll = new Set(watched.map(w => `${w.season_number}x${w.episode_number}`))

  // "Watched up to here": every episode before this one (earlier seasons by
  // TMDB's episode count, this season by its list) that isn't marked yet, plus
  // this one. Episodes already watched keep their date and watches. In a
  // rewatch round: every one below the round gets one more watch.
  async function watchUpTo(epNum: number) {
    const refs: EpisodeKey[] = []
    for (const s of realSeasons) {
      if (s.season_number >= season) continue
      for (let e = 1; e <= s.episode_count; e++) refs.push({ season: s.season_number, episode: e })
    }
    for (const ep of seasonData?.episodes ?? []) if (ep.episode_number <= epNum) refs.push({ season, episode: ep.episode_number })
    const label = `S${String(season).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`
    if (rewatch) {
      const todo = refs.filter(belowRound)
      if (todo.length === 0) return
      const timed = await withWhen(todo, `Watched again up to ${label}`, 'again')
      if (!timed) return
      // Unwatched ones get their first watch, the rest one more — both through the one write path.
      await runMarkRefs(timed, 'again', `Marking up to ${label}…`, `Watched again up to ${label}`)
      return
    }
    const todo = refs.filter(r => !watchedAll.has(`${r.season}x${r.episode}`))
    if (todo.length === 0) return
    const timed = await withWhen(todo, `Up to ${label} · watched ones keep their date`, 'watched')
    if (!timed) return
    await runMarkRefs(timed, 'watched', `Marking up to ${label}…`, `Watched up to ${label}`)
  }

  const epLabel = (r: EpisodeKey) => `S${r.season} · E${r.episode}`

  // Marks exactly the skipped episodes, through the same when-watched prompt.
  async function markGaps() {
    const timed = await withWhen(gaps.map(episode => ({ season, episode })), 'Marks only these episodes', 'watched')
    if (!timed) return
    await runMarkRefs(timed, 'watched', `Marking ${plural(timed.length)} as watched…`, 'Marked as watched')
  }

  // Trakt's "when did you watch it?": each episode gets its own time — with
  // Release date, its own air date. Null = cancelled, or handed to the Spread
  // popup: for several episodes the sheet's 5th option, "Spread over dates…",
  // opens it for exactly these episodes, saving as `mode` says.
  // `strict`: changing a date — an episode with no known air date is left as
  // it is instead of getting today's date.
  async function withWhen(refs: EpisodeKey[], verb: string, mode: SpreadMode, strict = false, pick?: WatchPickAnswer) {
    const one = refs.length === 1 ? refs[0] : null
    const air = one && one.season === season ? (seasonData?.episodes ?? []).find(e => e.episode_number === one.episode)?.air_date : null
    const prompt = {
      title: one ? `${tv.name} · ${epLabel(one)}` : `${tv.name} · ${refs.length} episodes`,
      subtitle: verb,
      releaseLabel: one ? (air ? formatDate(air) : null) : 'each air date',
    }
    const when = offersSpread(refs.length) ? await askMany(prompt) : await ask(prompt)
    if (!when) return null
    if (when.kind === 'spread') {
      setSpread({ only: refs, mode, pick })
      return null
    }
    const now = new Date().toISOString()
    const dates = when.kind === 'release' ? await episodeAirDates(qc, tv.id, refs) : new Map<string, string | null>()
    const known = strict && when.kind === 'release' ? refs.filter(r => !!dates.get(`${r.season}x${r.episode}`)) : refs
    if (known.length < refs.length) toast.warning(`${refs.length - known.length} episode${refs.length - known.length === 1 ? '' : 's'} left as they were — TMDB has no air date`)
    return known.map(r => ({ ...r, at: resolveWatchedAt(when, dates.get(`${r.season}x${r.episode}`), 'episode', now)! }))
  }

  const plural = (n: number) => `${n} episode${n > 1 ? 's' : ''}`

  // useMarkEpisodeWatched refreshes progress + the schedule (the DB trigger
  // deletes a watched episode's planned block, migration 043) and toasts errors.
  async function markSelectedWatched() {
    const refs = await withWhen(selectedUnwatched.map(episode => ({ season, episode })), 'When did you watch it?', 'watched')
    if (refs) await runMarkRefs(refs, 'watched', `Marking ${plural(refs.length)} as watched…`, 'Marked as watched')
  }
  async function watchSelectedAgain() {
    const refs = await withWhen(selectedWatched.map(episode => ({ season, episode })), 'When did you watch it again?', 'again')
    if (refs) await runMarkRefs(refs, 'again', `Adding a watch to ${plural(refs.length)}…`, refs.length === 1 ? 'Watch added' : `${refs.length} watches added`)
  }
  // Change when episodes already watched were watched (Release date = each
  // one's own air date). Each episode keeps every watch but the one chosen —
  // the latest unless the user picks (migration 149).
  async function changeDates(allRefs: EpisodeKey[], verb: string) {
    // Only watches that are real plays move: an episode whose watches all wait
    // for Trakt's dates (placeholders) is left out until the next sync links it.
    const refs = allRefs.filter(r => { const row = rowOf(r); return !!row && editableOf(row).length > 0 })
    const waiting = allRefs.length - refs.length
    if (waiting) toast.info(`${waiting} episode${waiting === 1 ? '' : 's'} wait for Trakt's dates — the next sync brings them`)
    if (!refs.length) return
    const rows = refs.map(rowOf).filter((r): r is WatchedEpisode => !!r)
    const multi = rows.filter(r => editableOf(r).length > 1)
    let pick: WatchPickAnswer = 'latest'
    if (multi.length) {
      const a = await pick$.ask(refs.length === 1
        ? { title: `${tv.name} · ${epLabel(refs[0])}`, watches: watchesOf(multi[0]), traktWaits }
        : { title: `${tv.name} · ${refs.length} episodes`, several: multi.length })
      if (!a) return
      pick = a
    }
    const timed = await withWhen(refs, verb, 'redate', true, pick)
    if (!timed || timed.length === 0) return
    setMarking(true)
    const ok = await withProgress(
      () => setDates.mutateAsync({
        tvEntryId,
        episodes: timed.map(t => { const row = rowOf(t); return { ...t, watchId: row ? watchFor(editableOf(row), pick)?.id ?? null : null } }),
      }).then(n => n),
      { loading: 'Changing watched dates…', success: timed.length === 1 ? 'Watched date changed' : 'Watched dates changed' },
    )
    if (ok != null) setSelected(new Set())
    setMarking(false)
  }
  const changeSelectedDates = () => changeDates(selectedWatched.map(episode => ({ season, episode })), 'Change when you watched it')
  const changeAllDates = () => changeDates(watched.map(w => ({ season: w.season_number, episode: w.episode_number })), `Every watched episode (${watched.length})`)

  // Not watched: the one delete flow (asks, then "· Undo"); every play of them leaves Trakt.
  async function unmarkSelected() {
    const ids = selectedWatched.filter(n => !selectedWaiting.includes(n)).map(n => watchedMap.get(n)?.id).filter((x): x is string => !!x)
    if (!ids.length) {
      if (selectedWaiting.length) toast.info(WAITS_FOR_TRAKT)
      return
    }
    const left = selectedWaiting.length
    const result = await unmark.run(ids, {
      title: `Mark ${plural(ids.length)} as not watched?`,
      message: `Removes every watch of ${ids.length === 1 ? 'it' : 'them'} here and EVERY play of ${ids.length === 1 ? 'it' : 'them'} on Trakt — the ones the app doesn't know too.`
        + (left ? ` ${plural(left)} wait${left === 1 ? 's' : ''} for Trakt's dates and stay${left === 1 ? 's' : ''} as ${left === 1 ? 'it is' : 'they are'}.` : ''),
      confirmLabel: 'Mark not watched',
      done: ids.length === 1 ? 'Marked as not watched' : `${ids.length} episodes marked as not watched`,
      restored: 'Watched again, every watch back',
    })
    if (result === 'deleted') setSelected(new Set())
  }

  // The watch list of one episode: add, re-date or remove single watches.
  const sheetRow = watchesFor != null ? watchedMap.get(watchesFor) ?? null : null
  const sheetRef = watchesFor != null ? { season, episode: watchesFor } : null
  async function removeWatch(w: Watch) {
    const last = (sheetRow ? watchesOf(sheetRow).length : 0) <= 1
    await removeWatches.run([w.id], {
      title: 'Delete this watch?',
      message: last
        ? `${watchDate(w)} is its only watch: the episode becomes not watched. On Trakt only this play goes.`
        : `${watchDate(w)} — on Trakt only this play goes; the other watches stay.`,
      confirmLabel: 'Delete',
      done: last ? 'Watch deleted · not watched' : 'Watch deleted',
    })
  }

  // Plan pre-fills from the selected episodes (items/planThis: title, summed runtimes, one episode's link).
  const selectedEpisodes = (seasonData?.episodes ?? []).filter(e => selected.has(e.episode_number))
  function openPlan() {
    void planThis({
      kind: 'tv', id: tvEntryId, show: tv.name, season, date: TODAY, runtimeMinutes: tv.episode_run_time?.[0] ?? 45,
      episodes: selectedEpisodes.map(e => ({ number: e.episode_number, name: e.name, runtime: e.runtime })),
    })
    setSelected(new Set())
  }

  // Not at the end of its first time through yet: since when. Else the days of its first watches.
  const through = entry.status === 'completed' || !!again || allAiredWatched(tv, watched)
  const first = showFirstWatched(watched, through ? 'through' : entry.status === 'watching' ? 'watching' : 'aside', traktWaits)

  return (
    <div ref={list}>
      {dialog}
      {pick$.dialog}
      {sheetRow && sheetRef && (
        <WatchesSheet
          title={`${tv.name} · ${epLabel(sheetRef)}`}
          target="episode"
          watches={watchesOf(sheetRow)}
          editable={!!sheetRow.watches}
          traktWaits={traktWaits}
          busy={markWatched.isPending || setDates.isPending || removeWatches.busy}
          onClose={() => setWatchesFor(null)}
          onAdd={at => withProgress(
            () => markWatched.mutateAsync({ tvEntryId, episodes: [{ ...sheetRef, at: at ?? undefined }], again: true }).then(() => true),
            { loading: 'Adding a watch…', success: 'Watch added' })}
          onSetDate={(w, at) => withProgress(
            () => setDates.mutateAsync({ tvEntryId, episodes: [{ ...sheetRef, at: at ?? '1970-01-01T00:00:00.000Z', watchId: w.id }] }).then(() => true),
            { loading: 'Changing the date…', success: 'Watched date changed' })}
          onRemove={removeWatch}
        />
      )}
      {spread && (
        <SpreadWatchedSheet
          tvId={tv.id}
          tvName={tv.name}
          tvEntryId={tvEntryId}
          seasons={realSeasons.map(s => s.season_number)}
          defaultRuntime={tv.episode_run_time?.[0] ?? null}
          only={spread.only}
          mode={spread.mode}
          pick={spread.pick}
          traktWaits={traktWaits}
          onClose={saved => { setSpread(null); if (saved) setSelected(new Set()) }}
        />
      )}
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <SectionLabel>Episodes</SectionLabel>
        {first && <p className="text-micro text-fg-muted tabular-nums">{first}</p>}
      </div>

      <div className="mb-3 flex items-center gap-1">
        <div ref={strip} role="tablist" aria-label="Seasons" className="scroll-x flex min-w-0 flex-1 gap-1 pb-1">
          {realSeasons.map(s => {
            const done = watchedBySeason.get(s.season_number) ?? 0
            const pct = s.episode_count > 0 ? Math.min(100, (done / s.episode_count) * 100) : 0
            const active = season === s.season_number
            const complete = done === s.episode_count && s.episode_count > 0
            return (
              <button
                key={s.season_number}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => { setSeason(s.season_number); setSelected(new Set()) }}
                className={[
                  'slide-tab press-feedback min-h-[44px] shrink-0 rounded-control px-3 text-body font-semibold tabular-nums transition-colors',
                  active ? 'text-on-accent' : 'bg-surface-2 text-fg-2 hover:bg-surface-hover',
                ].join(' ')}
              >
                S{s.season_number}
                <span className="ml-1 text-micro font-medium opacity-75">
                  {done > 0 ? `${done}/${s.episode_count}` : s.episode_count}
                </span>
                <DoneMark done={complete} of={watchedRead ? `${s.season_number}` : null} label="Season watched" className={cx('ml-0.5 !inline-block align-[-1px] [&_svg]:!h-3 [&_svg]:!w-3', active && '!text-on-accent')} />
                {/* Season progress fill — the at-a-glance "where am I" bar. */}
                <span aria-hidden className="absolute inset-0 overflow-hidden rounded-control">
                  <span className={`bar-fill absolute bottom-0 left-0 h-[3px] rounded-full ${active ? 'bg-on-accent/70' : 'bg-success'}`} style={{ width: `${pct}%` }} />
                </span>
              </button>
            )
          })}
        </div>
        <Button size="sm" variant="ghost" icon={<CalendarRange />} onClick={() => setSpread({ mode: 'watched' })} disabled={marking} tip="Spread watched dates — mark a run of episodes watched across a period you remember, with breaks">
          <span className="hidden sm:inline">Spread</span>
        </Button>
        {watched.length > 0 && (
          <Button size="sm" variant="ghost" icon={<CalendarDays />} onClick={() => { void changeAllDates() }} disabled={marking} title="Dates — change the watched date of every watched episode — e.g. each to its release date">
            Dates
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setSelected(new Set((seasonData?.episodes ?? []).map(e => e.episode_number)))}
          disabled={isLoading || !seasonData}
          aria-label="Select all episodes"
        >
          {/* "All" on phones leaves the season tabs room on the same row. */}
          <span className="sm:hidden">All</span><span className="hidden sm:inline">Select all</span>
        </Button>
      </div>

      {selected.size > 0 && (
        // Two rows: what is selected (and Clear), then the actions that wrap as
        // needed — the count used to be squeezed to one letter per line.
        <div className="mb-2 flex flex-col gap-1.5 rounded-row border border-accent-500/30 bg-accent-50 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-body font-medium text-accent-700 tabular-nums">
              {selected.size} episode{selected.size > 1 ? 's' : ''} selected
            </span>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {selectedUnwatched.length > 0 && (
              <Button size="sm" onClick={markSelectedWatched} loading={marking} icon={<Check />}>
                {selectedWatched.length > 0 ? `Mark ${selectedUnwatched.length} watched` : 'Mark watched'}
              </Button>
            )}
            {selectedWatched.length > 0 && (
              <>
                <Button size="sm" variant="ghost" onClick={() => { void changeSelectedDates() }} disabled={marking} icon={<CalendarDays />}>Change date</Button>
                <Button size="sm" onClick={watchSelectedAgain} disabled={marking} icon={<RotateCcw />}>Watched again</Button>
                <Button size="sm" variant="ghost" onClick={unmarkSelected} disabled={marking || selectedWaiting.length === selectedWatched.length} icon={<Undo2 />}>Not watched</Button>
              </>
            )}
            {selected.size === 1 && (
              <Button size="sm" onClick={() => { void watchUpTo(Math.max(...selected)) }} disabled={marking} icon={<ListChecks />} tip="Up to here — watched to this episode">Up to</Button>
            )}
            {selected.size === 1 && selectedWatched.length === 1 && (
              <Button size="sm" variant="ghost" onClick={() => setWatchesFor(selectedWatched[0])} disabled={marking} icon={<History />}>Watches</Button>
            )}
            <Button size="sm" variant="primary" onClick={openPlan} icon={<CalendarPlus />}>Plan</Button>
          </div>
          {selectedWaiting.length > 0 && (
            <p className="text-micro text-fg-muted">
              <Hourglass aria-hidden className="mr-1 inline h-3 w-3 align-[-2px]" />
              {selectedWaiting.length === 1 ? 'One waits' : `${selectedWaiting.length} wait`} for Trakt's dates: Not watched leaves {selectedWaiting.length === 1 ? 'it' : 'them'} as {selectedWaiting.length === 1 ? 'it is' : 'they are'} until the next Trakt sync.
            </p>
          )}
        </div>
      )}

      {!isLoading && gaps.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-row border border-line bg-surface-2 px-3 py-1.5">
          <p className="min-w-0 flex-1 text-meta text-fg-2">
            {gaps.map(n => `E${n}`).join(', ')} {gaps.length === 1 ? "isn't" : "aren't"} marked watched
            {playback && <span className="text-fg-muted"> (Trakt has {gaps.length === 1 ? 'it' : 'them'} {gaps.some(n => pausedAt.has(n)) ? 'paused or unmarked' : 'unmarked'})</span>}
          </p>
          <Button size="sm" variant="ghost" icon={<Check />} onClick={() => { void markGaps() }} disabled={marking}>
            Mark {gaps.length === 1 ? 'it' : 'them'}
          </Button>
        </div>
      )}

      {isLoading ? (
        <EpisodesSkeleton />
      ) : (
        <div className="space-y-0.5">
          {(seasonData?.episodes ?? []).map(ep => {
            const isWatched  = watchedSet.has(ep.episode_number)
            const isSelected = selected.has(ep.episode_number)
            const watchedRow = watchedMap.get(ep.episode_number)
            const watches    = watchedRow ? sortWatches(watchesOf(watchedRow)) : []
            const runtime    = ep.runtime ?? tv.episode_run_time?.[0] ?? null
            const aired      = !!ep.air_date && ep.air_date <= TODAY
            const paused     = pausedAt.get(ep.episode_number) ?? null
            const isNext     = nextHere === ep.episode_number
            // In a rewatch, Up to here stays one tap on every episode still to watch in the round.
            const upToHere   = aired && (rewatch ? belowRound({ season, episode: ep.episode_number }) : !isWatched)
            // Watched more than once: when first, small; the counter beside the row has them all.
            const firstOf    = watches.length > 1 ? firstWatch(watches, traktWaits) : null
            const waitsForTrakt = firstOf === 'waits' || (watches.length > 0 && watches.every(w => isPlaceholder(w, traktWaits)))
            // What the row shows of its watches (watches.ts): in a rewatch round an episode reads as
            // done only once watched in it; ×N counts every watch ever; only the round's ✓ is green.
            const mark       = watchMark(watches, rewatch?.startedAt)
            const done       = mark.done

            return (
              <Fragment key={ep.episode_number}>
              <div data-episode={ep.episode_number} className="group flex items-center gap-1">
              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => toggleSelect(ep.episode_number)}
                className={[
                  'flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-row px-2 py-1 text-left transition-colors',
                  // Watched rows read as done at a glance: tinted, dimmed title, check badge.
                  isSelected ? 'bg-accent-50 ring-1 ring-inset ring-accent-500/30'
                    : done ? 'bg-success-soft/60 hover:bg-success-soft'
                    : 'hover:bg-surface-hover',
                ].join(' ')}
              >
                <span
                  aria-hidden
                  className={[
                    'grid h-4 w-4 shrink-0 place-items-center rounded border-2 transition-colors',
                    isSelected ? 'border-accent-500 bg-accent-500 text-on-accent' : 'border-line-strong',
                  ].join(' ')}
                >
                  {isSelected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5">
                    <span className={`shrink-0 text-micro font-bold tabular-nums ${done ? 'text-success' : 'text-fg-faint'}`}>
                      E{String(ep.episode_number).padStart(2, '0')}
                    </span>
                    <Truncate className={`min-w-0 text-body font-medium ${done ? 'text-fg-muted' : 'text-fg'}`}>{ep.name}</Truncate>
                    {isNext && <TonePill tone="info" className="shrink-0 self-center">Next</TonePill>}
                  </span>
                  {/* Each fact stays whole; the watches wrap between dates on a narrow row. */}
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-fg-muted tabular-nums">
                    {runtime && <span className="whitespace-nowrap">{runtime}m</span>}
                    {ep.air_date && (
                      <span className="whitespace-nowrap">{formatDate(ep.air_date)}</span>
                    )}
                    {/* One watch: its date (green outside a round only); 2+: the ×N counter beside the row. */}
                    {mark.line && <span className={`whitespace-nowrap font-medium ${mark.lineDone ? 'text-success' : ''}`}>{mark.line}</span>}
                    {firstOf && firstOf !== 'waits' && <span className="whitespace-nowrap">{firstWatchedWords(firstOf)}</span>}
                    {/* Placeholders: the real dates come with the next Trakt sync. */}
                    {waitsForTrakt && <Hourglass role="img" aria-label="Waiting for Trakt's dates" className="h-3 w-3 shrink-0 text-fg-muted"><title>Waiting for Trakt's dates</title></Hourglass>}
                    {!isWatched && paused != null && (
                      <TonePill tone="warn" className="shrink-0">Paused at {paused}%</TonePill>
                    )}
                  </span>
                </span>

                {done && (
                  <span aria-label="Watched" className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-success text-white">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
              </button>
              {upToHere && (
                <button
                  type="button"
                  onClick={() => { void watchUpTo(ep.episode_number) }}
                  disabled={marking}
                  title="Watched up to here"
                  aria-label={`Watched up to episode ${ep.episode_number}`}
                  className="grid min-h-[44px] w-11 shrink-0 place-items-center rounded-row text-fg-faint transition-colors hover:bg-surface-hover hover:text-success disabled:opacity-40"
                >
                  <ListChecks className="h-4 w-4" />
                </button>
              )}
              {/* The watch list: ×N from 2 watches (in place of the History icon), the icon for one —
                  last, so the counters line up at the edge in a round, where to-do rows also have Up to here. */}
              {isWatched && (
                <WatchHistoryButton counter={mark.counter} of={`episode ${ep.episode_number}`} onOpen={() => setWatchesFor(ep.episode_number)} disabled={marking} />
              )}
              </div>
              {following && place?.line && place.last?.season === season && place.last.episode === ep.episode_number && (
                <p className="px-2 py-1.5 text-meta font-medium text-fg-2 tabular-nums">{place.line}</p>
              )}
              </Fragment>
            )
          })}
          {later != null && (
            <Button size="sm" className="mt-2" icon={<ArrowRight />} tip={`Season ${later} — what comes next is there`} onClick={() => toLater(later)}>Season {later}</Button>
          )}
        </div>
      )}
    </div>
  )
}
