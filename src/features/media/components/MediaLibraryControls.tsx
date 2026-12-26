import { useState, type ReactNode } from 'react'
import { useUnsaved } from '../../../shared/query/useUnsaved'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { SkipForward, Trash2, CheckCircle2, Heart, Repeat } from 'lucide-react'
import { toast } from '../../../app/store'
import { useAsked } from '../../../shared/hooks/useAsked'
import { withProgress } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query/keys'
import { haptic } from '../../../shared/utils/haptics'
import { Button, SectionLabel, TonePill, Truncate, cx } from '../../../shared/ui'
import { STAGE_TONE, type Stage } from '../../../shared/theme/stage'
import { useMarkEpisodeWatched, useWatchedEpisodes } from '../hooks/useWatchedEpisodes'
import { episodeAirDates } from '../hooks/useTMDB'
import { useWatchedWhenPrompt } from '../hooks/useWatchedWhenPrompt'
import { resolveWatchedAt, seriesWatchedDates } from '../watchedWhen'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useAddMovie, useDeleteMovie, useUpdateMovie } from '../hooks/useMovies'
import { useAddTV, useDeleteTV, useUpdateTV } from '../hooks/useTVSeries'
import { useNextEpisode } from '../hooks/useNextEpisode'
import { useAddMovieWatch, useMovieNotWatched, useStartRewatch, WAITS_FOR_TRAKT } from '../hooks/useWatches'
import { useWatchesWaitForTrakt } from '../trakt/useTrakt'
import { rewatchOf } from '../rewatch'
import { cacheWatches, firstWatch, firstWatchedWords, isPlaceholder, rewatchStartRound, rewatchTotals, watchCounts } from '../watches'
import { airedUnwatched, allAiredWatched, atTheirTime, completedMovie, completedShow, movieStep, regularEpisodes, showStep } from '../statusRules'
import { PlanThisButton } from './PlanThisButton'
import { PlannedChip } from '../../items/components/LinkedPlanChips'
import { StarRating } from '../../../shared/components/StarRating'
import { MovieWatchedControls } from './MovieWatchedControls'
import { MovieWatchHistory } from './MovieWatchHistory'
import { CinemaVisits } from './CinemaVisits'
import { MovieWatchingInfo } from './MovieWatchingInfo'
import { SeriesFinishedControls } from './SeriesFinishedControls'
import { SpreadWatchedSheet } from './SpreadWatchedSheet'
import { todayStr } from '../../../shared/utils/dateUtils'
import { AddToListMenu } from './AddToListMenu'
import { QueueButton } from './QueueButton'
import { ReleaseReminderButton } from './ReleaseReminderButton'
import { BookmarkToggle } from './BookmarkToggle'
import { TRAKT_NOTE_MAX } from '../trakt/traktNotes'
import type { TMDBMovieFull, TMDBTVFull, UserMovieEntry, UserTVEntry, MediaStatus } from '../types'

// No manual "Upcoming" status: "coming soon" is derived from the release date
// (see libraryModel.ts), so a future-dated Wishlist item shows there by itself.
// "Unwatched" is not stored: it is the state of a title that is not in the
// library. Picking any other status adds it; picking Unwatched removes it.
type PillStatus = MediaStatus | 'unwatched'
const MOVIE_STATUSES: { value: PillStatus; label: string }[] = [
  { value: 'unwatched', label: 'Unwatched' },
  { value: 'wishlist',  label: 'Wishlist' },
  { value: 'watching',  label: 'Watching' },
  { value: 'completed', label: 'Completed' },
  { value: 'dropped',   label: 'Dropped' },
]

const TV_STATUSES: { value: PillStatus; label: string }[] = [
  { value: 'unwatched', label: 'Unwatched' },
  { value: 'wishlist',  label: 'Wishlist' },
  { value: 'watching',  label: 'Watching' },
  { value: 'paused',    label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'dropped',   label: 'Dropped' },
]

const PILL_STAGE: Record<PillStatus, Stage> = {
  unwatched: 'idle', wishlist: 'planned', watching: 'active', paused: 'paused', completed: 'done', dropped: 'dropped', upcoming: 'upcoming',
}

/** Status picker: an aligned grid (three columns on a phone, two in the md+ rail), each status in its shared stage colour (shared/theme/stage.ts). */
function StatusPills({ statuses, value, disabled, onPick, extra }: {
  statuses: typeof MOVIE_STATUSES
  value: PillStatus
  disabled?: boolean
  onPick: (s: PillStatus) => void
  /** One more cell after the statuses (a movie's "Watch again" fills the grid's free one). */
  extra?: ReactNode
}) {
  return (
    <div role="group" aria-label="Status" className="grid grid-cols-3 gap-1 md:grid-cols-2">
      {statuses.map(s => (
        <button
          key={s.value}
          type="button"
          aria-pressed={value === s.value}
          disabled={disabled}
          data-tone={STAGE_TONE[PILL_STAGE[s.value]]}
          onClick={() => { haptic('light'); onPick(s.value) }}
          className="stage-option press-feedback"
        >
          <span aria-hidden className="tone-dot" />
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{s.label}</span>
        </button>
      ))}
      {extra}
    </div>
  )
}

type EntryPatch = Partial<Pick<UserMovieEntry, 'watched_at' | 'rating' | 'personal_note' | 'repeat_count' | 'is_favorite'> & Pick<UserTVEntry, 'started_at' | 'finished_at'>> & { status?: MediaStatus }

interface Props {
  detail: TMDBMovieFull | TMDBTVFull
  isMovie: boolean
  userEntry?: UserMovieEntry | UserTVEntry | null
  /** Called after the title is removed from the library (adding keeps the popup open). */
  onRemoved?: () => void
}

/** Library state for one title: add, status, rating, note, progress, remove. */
export function MediaLibraryControls({ detail, isMovie, userEntry, onRemoved }: Props) {
  const movie = isMovie ? (detail as TMDBMovieFull) : null
  const tv = !isMovie ? (detail as TMDBTVFull) : null
  // The weekly report's bookmark (films only; shown while the film isn't out yet).
  // The release reminder's bell, in and out of the library (218 keeps a library show's premiere reminder; it shows here).
  const bell = <ReleaseReminderButton type={isMovie ? 'movie' : 'tv'} tmdbId={detail.id} title={isMovie ? movie!.title : tv!.name} posterPath={detail.poster_path ?? null} tmdbDate={(isMovie ? movie!.release_date : tv!.first_air_date) || null} />
  const bookmark = movie && <BookmarkToggle look="button" film={{ tmdbId: movie.id, title: movie.title, posterPath: movie.poster_path ?? null, releaseDate: movie.release_date || null, status: movie.status }} />
  const statuses = isMovie ? MOVIE_STATUSES : TV_STATUSES

  const addMovie    = useAddMovie()
  const addTV       = useAddTV()
  const removeMovie = useDeleteMovie()
  const removeTV    = useDeleteTV()
  const updateMovie = useUpdateMovie()
  const updateTV    = useUpdateTV()
  // The status has its own: a star or the heart on its way never holds the pills.
  const moveMovie   = useUpdateMovie()
  const moveTV      = useUpdateTV()
  const markWatched = useMarkEpisodeWatched()
  const startRewatch = useStartRewatch()
  const addMovieWatch = useAddMovieWatch()
  const movieNotWatched = useMovieNotWatched()
  const traktWaits = useWatchesWaitForTrakt()

  const entryId    = userEntry?.id
  const tvEntry    = !isMovie && userEntry ? (userEntry as UserTVEntry) : null
  const movieEntry = isMovie && userEntry ? (userEntry as UserMovieEntry) : null
  const watchesBusy = startRewatch.isPending || addMovieWatch.isPending || movieNotWatched.busy
  const updating   = watchesBusy || moveMovie.isPending || moveTV.isPending
  // A film just completed: its watch is the database's, here with the next read.
  const reading = useIsFetching({ queryKey: qk.media.userMovies() }) > 0
  const watchComing = movieEntry?.status === 'completed' && movieEntry.watches?.length === 0 && (updating || reading)
  // The status shows on the tap, for a new title and a rewatch too (no cached row says those yet).
  const asked = useAsked<PillStatus>(userEntry?.status ?? 'unwatched')
  // Into Completed or a rewatch the pills wait: what the next one does (one more round, "Not watched") goes by watches and
  // a round the database is still making.
  const holdStatus = watchesBusy || watchComing || asked.shown !== userEntry?.status || (asked.shown === 'completed' && updating)
  const rewatching = rewatchOf(userEntry)
  const firstOfFilm = movieEntry ? firstWatch(movieEntry.watches ?? cacheWatches(movieEntry), traktWaits) : null

  // The same source of truth as Daily's "Watch next" card (handles season
  // rollover from the real watched rows); the query is shared, so this is free.
  const nextEp = useNextEpisode(tvEntry?.id ?? null, tv?.id ?? null, tv?.number_of_episodes ?? null)
  const { data: watchedRows = [] } = useWatchedEpisodes(tvEntry?.id ?? null)
  // A placeholder waiting for Trakt's dates would go with the title: removing it waits too.
  const removeWaits = movieEntry
    ? !!movieEntry.watches?.some(w => isPlaceholder(w, traktWaits))
    : watchedRows.some(r => r.watches?.some(w => isPlaceholder(w, traktWaits)))
  // Counted from the watches, like every row's ×N (watches.ts).
  const rewatched = rewatchTotals(watchedRows)
  const qc = useQueryClient()
  const { ask, askMany, dialog } = useWatchedWhenPrompt()
  // "Spread over dates…" while completing: the Spread popup for this entry;
  // saving it marks the episodes, then completes the series with the plan's
  // first and last days as its start and finish.
  const [spreadFor, setSpreadFor] = useState<{ tvEntryId: string; startedAt: string | null } | null>(null)
  // The last aired day (TMDB's last_air_date is the latest aired episode).
  const lastAired = tv?.last_air_date ?? null

  // Private note (also the title's Trakt note), saved on blur; re-seeded when a
  // different entry is shown, or when the stored note changed (a Trakt sync)
  // while nothing new was typed here — so a stale field never saves an old
  // note over one that just came in (adjust-state-during-render, not an effect).
  const storedNote = userEntry?.personal_note ?? ''
  const [note, setNote] = useState(storedNote)
  const [noteSeen, setNoteSeen] = useState(storedNote)
  const [noteFor, setNoteFor] = useState(entryId)
  if (entryId !== noteFor || (storedNote !== noteSeen && (note === noteSeen || note.trim() === storedNote.trim()))) {
    setNoteFor(entryId)
    setNote(storedNote)
    setNoteSeen(storedNote)
  }

  const late = useUnsaved<{ id: string }>(['update_movie', 'update_tv'], v => v?.id === userEntry?.id) && 'is-unsaved'
  const patchEntry = (patch: EntryPatch): Promise<unknown> => {
    const write = isMovie && movieEntry
      ? (patch.status ? moveMovie : updateMovie).mutateAsync({ id: movieEntry.id, patch: patch as Parameters<typeof updateMovie.mutateAsync>[0]['patch'] })
      : tvEntry
        ? (patch.status ? moveTV : updateTV).mutateAsync({ id: tvEntry.id, patch: patch as Parameters<typeof updateTV.mutateAsync>[0]['patch'] })
        : Promise.resolve()
    if (patch.status) asked.ask(patch.status, write)
    return write
  }

  // The media hooks toast + log failures; withProgress adds per-call copy.
  // A title outside the library reads Unwatched; picking another status adds
  // it in that status. Completed asks when it was watched, exactly like
  // switching to Completed later; the date goes in with the new row. The popup
  // stays open on the title (now with its library controls).
  async function handleAdd(selectedStatus: MediaStatus) {
    const now = new Date().toISOString()
    const completed = selectedStatus === 'completed'
    let movieWatchedAt: string | null | undefined
    let tvWhen: Parameters<typeof resolveWatchedAt>[0] | null = null
    let spread = false
    if (completed && isMovie) {
      const when = await ask({ title: movie!.title, releaseLabel: movie!.release_date ? formatDate(movie!.release_date) : null })
      if (!when) return
      movieWatchedAt = resolveWatchedAt(when, movie!.release_date, 'movie', now)
    }
    if (completed && !isMovie) {
      const answer = await askMany({ title: tv!.name, subtitle: 'Marks every aired episode as watched.', releaseLabel: 'each air date' })
      if (!answer) return
      if (answer.kind === 'spread') spread = true
      else tvWhen = answer
    }
    if (spread) {
      // Added as Watching; the Spread popup's save makes it Completed (closing
      // it without saving leaves the series Watching, nothing marked).
      const adding = withProgress(
        () => addTV.mutateAsync({ tmdb: tv!, status: 'watching', dates: {} }),
        { loading: 'Adding to library…' },
      )
      showAsked('watching', adding)
      const entry = await adding
      if (entry) setSpreadFor({ tvEntryId: entry.id, startedAt: null })
      return
    }
    const adding = withProgress(async () => {
      if (isMovie) {
        await addMovie.mutateAsync({ tmdb: movie!, status: selectedStatus as UserMovieEntry['status'], watchedAt: movieWatchedAt })
      } else {
        // Completed: the dates follow the answer (Release date = first/last air day), not today.
        const dates = completed && tvWhen ? seriesWatchedDates(tvWhen, tv!.first_air_date, lastAired, now) : selectedStatus === 'watching' ? { started_at: now } : {}
        const entry = await addTV.mutateAsync({ tmdb: tv!, status: selectedStatus as UserTVEntry['status'], dates })
        if (tvWhen) await markAllAired(tvWhen, entry.id, [])
      }
      return true
    }, {
      loading: completed && !isMovie ? 'Adding and marking every aired episode…' : 'Adding to library…',
      success: `Added to library · ${statuses.find(s => s.value === selectedStatus)?.label ?? selectedStatus}`,
    })
    showAsked(selectedStatus, adding)
    await adding
  }

  /** A status another call writes, shown while it does; nothing answered = it failed (withProgress said why). */
  function showAsked(status: MediaStatus, write: Promise<unknown>) {
    asked.ask(status, write.then(done => { if (!done) throw new Error('not stored') }))
  }

  async function handleRemove() {
    if (!entryId) return
    if (removeWaits) {
      toast.info(WAITS_FOR_TRAKT)
      return
    }
    const question = {
      title: `Remove "${isMovie ? movie!.title : tv!.name}" from your library?`,
      message: 'With Trakt connected, its watch history, rating and watchlist entry are removed there too. Undo puts the title back here and its watches on Trakt again, each as a new play at its own date.',
      confirmLabel: 'Remove',
      done: 'Removed from library',
    }
    const result = isMovie ? await removeMovie.run([entryId], question) : await removeTV.run([entryId], question)
    if (result === 'deleted' || result === 'gone') onRemoved?.()
  }

  // Completing a whole series marks every aired episode not marked yet (each
  // with the chosen time — Release date = its own air date), like Trakt.
  async function markAllAired(when: Parameters<typeof resolveWatchedAt>[0], tvEntryId = tvEntry?.id, watched = watchedRows) {
    if (!tvEntryId || !tv) return
    const all = regularEpisodes(tv)
    const todo = atTheirTime(airedUnwatched(all, await episodeAirDates(qc, tv.id, all), watched, todayStr()), when, new Date().toISOString())
    if (todo.length) await markWatched.mutateAsync({ tvEntryId, episodes: todo })
  }

  // Watch it again: Watching + a round the database plans (161; the hook says
  // "Rewatching · Nth time"). `round` is only the pre-161 fallback: one more
  // than its fewest watches (a movie: its watches + 1).
  async function handleWatchAgain() {
    const round = movieEntry
      ? (movieEntry.watches ?? cacheWatches(movieEntry)).length + 1
      : rewatchStartRound([...watchCounts(watchedRows.filter(w => w.season_number > 0)).values()])
    const start = startRewatch.mutateAsync({ kind: movieEntry ? 'movie' : 'tv', id: entryId!, round })
    asked.ask('watching', start)
    await start.catch(() => { /* the hook reports it */ })
  }

  // A movie watched again: one more watch at its time (the database ends the round).
  async function finishMovieRewatch() {
    if (!movieEntry) return
    const when = await ask({ title: movie!.title, subtitle: 'When did you finish watching it again?', releaseLabel: movie!.release_date ? formatDate(movie!.release_date) : null })
    if (!when) return
    const at = resolveWatchedAt(when, movie!.release_date, 'movie', new Date().toISOString())
    await withProgress(() => addMovieWatch.mutateAsync({ entry: movieEntry, at }).then(() => true), { loading: 'Adding a watch…', success: 'Watched again · Completed' })
  }

  // A show on Watching or Paused with every aired episode watched and no round: watching it
  // again starts here (161's app_start_rewatch — any title being watched may start one).
  const canStartRewatch = !!tvEntry && (tvEntry.status === 'watching' || tvEntry.status === 'paused') && !rewatching && allAiredWatched(tv, watchedRows)

  // What a status does is statusRules' — the same for several titles at once (useManyTitles).
  async function handleStatusChange(status: MediaStatus) {
    const now = new Date().toISOString()
    const step = movieEntry ? movieStep(movieEntry, status) : tvEntry ? showStep(tvEntry, status, () => allAiredWatched(tv, watchedRows), now) : null
    if (!step) return
    const save = (patch: EntryPatch, success = 'Status updated') => { void withProgress(() => patchEntry(patch), { loading: 'Updating status…', success }) }
    switch (step.do) {
      // Ending a rewatch: a movie gets its new watch; a show simply goes back to Completed.
      case 'finish-rewatch': return finishMovieRewatch()
      case 'end-rewatch': return save(step.patch, 'Rewatch ended · Completed')
      // The round starts in one write and says which ("Rewatching · 3rd time").
      case 'start-rewatch': return handleWatchAgain()
      // The Not watched question and its Undo.
      case 'not-watched': await movieNotWatched.run(movieEntry!, traktWaits); return
      case 'patch': return save(step.patch)
      case 'complete': break
    }
    if (movieEntry) {
      const when = await ask({ title: movie!.title, releaseLabel: movie!.release_date ? formatDate(movie!.release_date) : null })
      if (when) save(completedMovie(when, movie!.release_date, now))
      return
    }
    const when = await askMany({ title: tv!.name, subtitle: 'Marks every aired episode you haven’t marked yet.', releaseLabel: 'each air date' })
    if (!when) return
    if (when.kind === 'spread') {
      setSpreadFor({ tvEntryId: tvEntry!.id, startedAt: tvEntry!.started_at ?? null })
      return
    }
    const marking = withProgress(() => markAllAired(when).then(() => true), { loading: 'Marking every aired episode…' })
    showAsked('completed', marking)
    if (await marking) save(completedShow(tvEntry!, when, tv!.first_air_date, lastAired, now))
  }

  const spreadDialog = spreadFor && tv ? (
    <SpreadWatchedSheet
      tvId={tv.id}
      tvName={tv.name}
      tvEntryId={spreadFor.tvEntryId}
      seasons={(tv.seasons ?? []).filter(x => x.season_number > 0).map(x => x.season_number)}
      defaultRuntime={tv.episode_run_time?.[0] ?? null}
      onClose={() => setSpreadFor(null)}
      onSaved={({ firstAt, lastAt }) => moveTV.mutateAsync({
        id: spreadFor.tvEntryId,
        patch: { status: 'completed', finished_at: lastAt, started_at: spreadFor.startedAt ?? firstAt },
      })}
    />
  ) : null

  function saveNote() {
    if (note.trim() === (userEntry?.personal_note ?? '')) return
    void withProgress(() => patchEntry({ personal_note: note.trim() || null }), { loading: 'Saving note…', success: 'Note saved' })
  }

  // Records a real watched-episode row; the next episode comes from
  // useNextEpisode (season rollover), never `current_episode + 1`.
  async function handleNextEpisode() {
    if (!tvEntry) return
    const info = nextEp.data
    if (!info || info.caughtUp || info.season == null || info.episode == null) {
      toast.success('Caught up — no next episode')
      return
    }
    const { season, episode } = info
    const when = await ask({ title: `${tv!.name} · S${season} · E${episode}`, releaseLabel: info.airDate ? formatDate(info.airDate) : null })
    if (!when) return
    const at = resolveWatchedAt(when, info.airDate, 'episode', new Date().toISOString())!
    // In a rewatch round the next episode gets one more watch; its earlier ones keep their dates.
    await withProgress(
      () => markWatched.mutateAsync({ tvEntryId: tvEntry.id, episodes: [{ season, episode, at }], again: !!info.rewatch }),
      { loading: 'Marking next episode watched…', success: `S${season} E${episode} watched` },
    )
  }

  if (!userEntry || !entryId) {
    return (
      <div className="space-y-3">
        {dialog}
        {spreadDialog}
        <StatusPills statuses={statuses} value={asked.shown} disabled={addMovie.isPending || addTV.isPending}
          onPick={s => { if (s !== 'unwatched') void handleAdd(s) }} />
        <div className="flex flex-wrap items-center gap-2">
          {/* A movie not in the library (Discover's "In cinemas"): Plan and Cinema still plan it, without a link. */}
          {isMovie && <PlanThisButton entryId={null} title={movie!.title} runtimeMinutes={movie!.runtime} />}
          <QueueButton type={isMovie ? 'movie' : 'show'} tmdb={detail.id} title={isMovie ? movie!.title : tv!.name} />
          {bookmark}
          {bell}
          <AddToListMenu items={[{ type: isMovie ? 'movie' : 'show', tmdb: detail.id, title: isMovie ? movie!.title : tv!.name }]} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {dialog}
      {spreadDialog}
      <div className="space-y-2">
        <StatusPills statuses={statuses} value={asked.shown} disabled={holdStatus} onPick={s => { void (s === 'unwatched' ? handleRemove() : handleStatusChange(s)) }}
          extra={movieEntry?.status === 'completed' ? (
            // The labelled shortcut for a rewatch (Watching on a finished film does the same since 161).
            <button type="button" disabled={updating} data-tone={STAGE_TONE.active} onClick={() => { haptic('light'); void handleWatchAgain() }} className="stage-option press-feedback">
              <Repeat aria-hidden className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Watch again</span>
            </button>
          ) : null} />
        {tvEntry && rewatching ? (
          // The header says which time and how far; here, where it goes on.
          <p className="text-meta text-fg-muted tabular-nums">
            Rewatching{nextEp.data?.rewatch && (nextEp.data.caughtUp
              ? ' · all watched again'
              : nextEp.data.season != null && ` · next S${String(nextEp.data.season).padStart(2, '0')}E${String(nextEp.data.episode).padStart(2, '0')}`)}
          </p>
        ) : tvEntry && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-meta text-fg-muted tabular-nums">Progress: S{tvEntry.current_season} E{tvEntry.current_episode}</p>
            {canStartRewatch && (
              // The hook says which ("Rewatching · 3rd time", "· since …" when it picked up a pass under way).
              <Button size="sm" variant="ghost" icon={<Repeat />} disabled={updating} loading={startRewatch.isPending} onClick={() => { void handleWatchAgain() }}
                title="Start rewatch — watch it again from the start: progress starts over until every episode is watched again">
                Start rewatch
              </Button>
            )}
          </div>
        )}
        {tvEntry && rewatched.episodes > 0 && (
          // A count for the whole show; each episode's watches and their dates are in its watch list.
          // The label stops at the pill's box (the md+ rail is 15rem): Truncate shows the rest on hover or tap.
          <TonePill tone="info" className="tabular-nums">
            <Repeat aria-hidden className="h-3.5 w-3.5 shrink-0" />
            <Truncate>{`${rewatched.episodes} episode${rewatched.episodes === 1 ? '' : 's'} rewatched · ${rewatched.extraWatches} extra watch${rewatched.extraWatches === 1 ? '' : 'es'}`}</Truncate>
          </TonePill>
        )}
        {movieEntry?.status === 'watching' && (rewatching
          ? (
            // Watched again (the header says which time): when it was first, and every watch so far behind ×N (the History icon for one).
            <div className="flex items-center gap-1">
              <p className="min-w-0 flex-1 text-meta text-fg-muted tabular-nums">{firstOfFilm ? firstWatchedWords(firstOfFilm) : 'Rewatching'}</p>
              <MovieWatchHistory entry={movieEntry} disabled={updating} className="-my-1" />
            </div>
          )
          : <MovieWatchingInfo entry={movieEntry} />)}
        {movieEntry?.status === 'completed' && !watchComing && (
          <MovieWatchedControls entry={movieEntry} releaseDate={movie!.release_date ?? null} disabled={updating} />
        )}
        {tvEntry?.status === 'completed' && (
          <SeriesFinishedControls entry={tvEntry} lastAirDate={tv!.last_air_date ?? null} disabled={updating} onPatch={patchEntry} onWatchAgain={() => { void handleWatchAgain() }} />
        )}
        {movieEntry && <CinemaVisits entry={movieEntry} />}
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <SectionLabel>Your rating</SectionLabel>
          <button
            type="button"
            aria-pressed={!!userEntry.is_favorite}
            data-pop=""
            disabled={watchesBusy}
            title={userEntry.is_favorite ? 'Remove from favorites' : 'Add to favorites (synced with Trakt)'}
            onClick={() => { haptic('light'); void patchEntry({ is_favorite: !userEntry.is_favorite }).catch(() => { /* the hook says why; the heart goes back */ }) }}
            className="-my-2 grid min-h-[44px] min-w-[44px] place-items-center rounded-control text-fg-muted hover:text-danger aria-pressed:text-danger"
          >
            <Heart aria-hidden className={cx('h-5 w-5', userEntry.is_favorite && 'fill-current', late)} />
          </button>
        </div>
        <div className={cx(late)}><StarRating
          value={(movieEntry ?? tvEntry)?.rating}
          onChange={value => { void patchEntry({ rating: value }).catch(() => { /* the hook says why; the stars go back */ }) }}
          disabled={watchesBusy}
        /></div>
      </div>

      <div>
        <label htmlFor="media-note" className="field-label">Your note</label>
        <textarea
          id="media-note"
          value={note}
          onChange={e => setNote(e.target.value)}
          onBlur={saveNote}
          placeholder="Private note…"
          rows={2}
          className="input min-h-[56px] w-full resize-y py-2"
        />
        {/* The note is also the title's Trakt note; Trakt's limit is 500 characters (traktNotes.ts). */}
        {note.trim().length > TRAKT_NOTE_MAX && (
          <p className="mt-1 text-micro text-fg-muted">
            Trakt keeps notes up to {TRAKT_NOTE_MAX} characters: it gets the first {TRAKT_NOTE_MAX - 1} and “…”, the whole note stays here.
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-1 sm:gap-2">
        {isMovie && <PlanThisButton entryId={entryId} title={movie!.title} runtimeMinutes={movie!.runtime} />}
        {/* A show's own screen: its nearest open plan (any episode), which opens it. Episodes are planned below. */}
        {!isMovie && <PlannedChip kind="tv" id={entryId} />}
        {tvEntry?.status === 'watching' && (
          <Button size="sm" icon={<SkipForward />} onClick={handleNextEpisode} loading={markWatched.isPending}
            title="Next episode — record the next episode as watched">
            Next episode
          </Button>
        )}
        {movieEntry?.status === 'watching' && (
          <Button size="sm" icon={<CheckCircle2 />} disabled={updating}
            onClick={() => { void (rewatching ? finishMovieRewatch() : handleStatusChange('completed')) }}>
            Mark watched
          </Button>
        )}
        <QueueButton type={isMovie ? 'movie' : 'show'} tmdb={detail.id} title={isMovie ? movie!.title : tv!.name} />
        {bookmark}
        {bell}
        <AddToListMenu items={[{ type: isMovie ? 'movie' : 'show', tmdb: detail.id, title: isMovie ? movie!.title : tv!.name }]} />
        {/* Icon-only on phones so the row fits one line at 393px. */}
        <Button size="sm" variant="ghost" icon={<Trash2 />} className="text-danger max-sm:px-2.5" onClick={handleRemove}
          aria-label="Remove from library" disabled={removeMovie.busy || removeTV.busy}>
          <span className="max-sm:sr-only">Remove</span>
        </Button>
      </div>
    </div>
  )
}
