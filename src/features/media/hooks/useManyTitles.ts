import { useIsMutating, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast, useToastStore, type ToastAction } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useEntityModal } from '../../../shared/modals'
import { qk, STALE } from '../../../shared/query'
import { todayStr } from '../../../shared/utils/dateUtils'
import { deleteRows, restoreAnswer, restoreRows, type DeletedRows } from '../../../shared/utils/deletedRows'
import { logError } from '../../../shared/utils/logError'
import { fetchEntryStates } from '../api/entryStatesApi'
import { updateMovieEntry } from '../api/moviesApi'
import { fetchMovieWatches } from '../api/movieWatchesApi'
import { putMovieWatchesBack, putStatusBack, roundBefore, takeMovieWatches, takenFrom, type StatusBefore, type WatchesTaken } from '../api/notWatchedApi'
import { getBasic, getTVFull } from '../api/tmdbApi'
import { updateTVEntry } from '../api/tvApi'
import { fetchWatchedEpisodes, markEpisodesWatched } from '../api/watchedEpisodesApi'
import { addWatches, setWatchDates, startRewatch } from '../api/watchesApi'
import { MOST_WATCHES, eachOf, nTitles, names, removeGroups, resultLine, watchChanges } from '../manyRules'
import { airedUnwatched, allAiredWatched, atTheirTime, completedMovie, completedShow, movieStep, regularEpisodes, showStep, type StatusStep } from '../statusRules'
import { toastsAside } from '../toastsAside'
import { scheduleTraktSync } from '../trakt/traktAutoSync'
import { useTraktStatus, useWatchesWaitForTrakt } from '../trakt/useTrakt'
import type { MediaStatus, TMDBTVFull, UserMovieEntry, UserTVEntry, WatchedEpisode } from '../types'
import { isPlaceholder, type Watch } from '../watches'
import { resolveWatchedAt, type WatchedWhen } from '../watchedWhen'
import { episodeAirDates } from './useTMDB'
import type { useWatchedWhenPrompt } from './useWatchedWhenPrompt'
import { num } from '../../../shared/utils/number'

/** A title of the library that was ticked, with its entry. */
export type ManyTitle = { key: string; tmdb: number; title: string } & ({ type: 'movie'; entry: UserMovieEntry } | { type: 'tv'; entry: UserTVEntry })

/** One title's change, worked out before anything is asked or written. */
interface Planned {
  t: ManyTitle
  step: StatusStep
  /** A film's watches, or a show's watched episodes, read just now. */
  watches: Watch[]
  rows: WatchedEpisode[]
  tv?: TMDBTVFull
  /** A show completed: the aired episodes with no watch yet. */
  todo: ReturnType<typeof airedUnwatched>
  /** How it stood before the first try, when this is a Retry of one that got halfway. */
  first?: Planned
}
/** The way back: the columns as they were, and a film's watches that were taken off. */
interface Done { t: ManyTitle; before: StatusBefore | { is_favorite: boolean }; plan?: Planned; taken?: WatchesTaken }
interface Back extends Done { added: string[]; moved: { id: string; at: string | null }[] }
interface Failed { t: ManyTitle; why: string; again: Planned | null }

const RUNNING = ['media-many'] as const
/** Still on when the page was left and opened again. */
export const useManyRunning = () => useIsMutating({ mutationKey: RUNNING }) > 0

/** How far a run is: a toast that counts, so it is there on every page; none for one that takes no time. A new version of the app waits for it, as for an open popup (swUpdateRules). */
function progress(words: string, of: number) {
  let id = '', done = 0
  const line = () => (done > 0 ? `${words} · ${done} of ${of}` : `${words}…`)
  const timer = window.setTimeout(() => { id = toast.loading(line()) }, 300)
  const open = document.createElement('i')
  open.hidden = true
  open.setAttribute('aria-modal', 'true')
  document.body.append(open)
  return {
    at: (n: number) => { done = n; if (id) useToastStore.setState(s => ({ toasts: s.toasts.map(x => (x.id === id ? { ...x, message: line() } : x)) })) },
    end: () => { window.clearTimeout(timer); toast.dismiss(id); open.remove() },
  }
}

const patch = (t: ManyTitle, p: Record<string, unknown>): Promise<unknown> => (t.type === 'movie' ? updateMovieEntry(t.entry.id, p) : updateTVEntry(t.entry.id, p))
/** A title's way back, from how it stood when its change was planned — the first time, when this is a Retry. */
function asItWas(p: Planned): Pick<Done, 'before' | 'taken'> {
  const { t, step, watches } = p.first ?? p
  if (t.type === 'tv') return { before: { status: t.entry.status, ...roundBefore(t.entry), started_at: t.entry.started_at, finished_at: t.entry.finished_at } }
  if (step.do === 'not-watched') { const taken = takenFrom({ ...t.entry, watches }); return { before: taken.before, taken } }
  // A film with a date and no watch (from before each watch had its own) would lose the date with its new watch.
  return { before: { status: t.entry.status, ...roundBefore(t.entry), ...(watches.length === 0 && t.entry.watched_at ? { watched_at: t.entry.watched_at } : {}) } }
}
/** A Retry that finds the title where it should be: the try before got through, only its answer was lost. */
const landed = (p: Planned) => !!p.first && p.step.do === 'patch' && p.step.same
const waiting = (watches: readonly Watch[] | undefined, traktWaits: boolean) => !!watches?.some(w => isPlaceholder(w, traktWaits))

/** Reads what decides a title's step: a film's watches (all at once), a show's episodes and TMDB's live data — where the status asks for them. */
async function plan(qc: QueryClient, given: readonly ManyTitle[], status: MediaStatus, now: string, first: ReadonlyMap<string, Planned>, onProgress: (n: number) => void) {
  // As they stand in the database, not on the screen: a try before this one may have got further than it could say.
  const idsOf = (type: ManyTitle['type']) => given.flatMap(t => (t.type === type ? [t.entry.id] : []))
  const [movies, shows] = await Promise.all([fetchEntryStates('movie', idsOf('movie')), fetchEntryStates('tv', idsOf('tv'))])
  const titles = given.map(t => ({ ...t, entry: { ...t.entry, ...(t.type === 'movie' ? movies : shows).get(t.entry.id) } }) as ManyTitle)
  const films = status === 'wishlist' || status === 'completed' ? await fetchMovieWatches(titles.flatMap(t => (t.type === 'movie' ? [t.entry.id] : []))) : null
  const planned = await eachOf(titles, async (t): Promise<Planned> => {
    if (!(t.type === 'movie' ? movies : shows).has(t.entry.id)) throw new Error('it is not in your library any more')
    if (t.type === 'movie') {
      const own = films?.get(t.entry.id) ?? t.entry.watches ?? []
      return { t, step: movieStep({ ...t.entry, watches: own }, status), watches: own, rows: [], todo: [] }
    }
    // Only these two ask what of it has aired and been watched.
    const reads = (status === 'completed' && t.entry.status !== 'completed') || (status === 'watching' && t.entry.status === 'completed')
    if (!reads) return { t, step: showStep(t.entry, status, () => false, now), watches: [], rows: [], todo: [] }
    const [tv, rows] = await Promise.all([
      qc.fetchQuery({ queryKey: qk.media.tmdbQuery('full', 'tv', t.tmdb), queryFn: () => getTVFull(t.tmdb), staleTime: STALE.hour }),
      fetchWatchedEpisodes(t.entry.id),
    ])
    const step = showStep(t.entry, status, () => allAiredWatched(tv, rows), now)
    if (step.do !== 'complete') return { t, step, watches: [], rows, tv, todo: [] }
    const all = regularEpisodes(tv), dates = await episodeAirDates(qc, tv.id, all)
    // A season TMDB didn't answer would be left unwatched without a word.
    const missing = all.find(e => e.episode === 1 && !dates.has(`${e.season}x1`))
    if (missing) throw new Error(`TMDB didn't answer for season ${missing.season}`)
    return { t, step, watches: [], rows, tv, todo: airedUnwatched(all, dates, rows, todayStr()) }
    // Two shows side by side: each asks TMDB for all its seasons at once, and TMDB takes about 40 questions a second.
  }, onProgress, 2)
  return planned.map(r => ('ok' in r ? { ...r, ok: { ...r.ok, first: first.get(r.item.key) } } : r))
}

/** One title's change: the writes its own page makes, in the same order. */
async function write(p: Planned, when: WatchedWhen | null, now: string): Promise<void> {
  const { t, step, todo, tv, watches, first } = p
  if (landed(p)) return
  switch (step.do) {
    case 'patch': case 'end-rewatch': await patch(t, { ...step.patch }); return
    case 'start-rewatch': await startRewatch(t.type, t.entry.id); return
    case 'not-watched': await takeMovieWatches({ ...(t.entry as UserMovieEntry), watches }); return
    case 'finish-rewatch': case 'complete': break
  }
  if (!when) throw new Error('No date was chosen')
  if (t.type === 'movie') {
    let release = t.entry.movie.release_date
    // Stored when it was added: one that was still to come may have moved.
    if (when.kind === 'release' && (!release || release > t.entry.created_at.slice(0, 10))) release = (await getBasic('movie', t.tmdb)).release_date ?? release
    if (step.do === 'complete') await patch(t, { ...completedMovie(when, release, now) })
    // The try before wrote its watch: not a second one, here or on Trakt.
    else if (first && watchChanges(first.watches, watches).added.length > 0) await patch(t, { status: 'completed' })
    else await addWatches([{ target: { kind: 'movie', movieEntryId: t.entry.id }, at: resolveWatchedAt(when, release, 'movie', now) }])
    return
  }
  if (todo.length) await markEpisodesWatched(t.entry.id, atTheirTime(todo, when, now), now)
  try {
    await patch(t, { ...completedShow(t.entry, when, tv?.first_air_date, tv?.last_air_date ?? null, now) })
  } catch (e) {
    const marked = (first ?? p).todo.length
    throw marked > 0 ? new Error(`${marked} ${marked === 1 ? 'episode' : 'episodes'} marked, status not saved (${(e as Error).message})`) : e
  }
}

/** What the writes left, read once: each title's own new watches and moved dates. */
async function waysBack(done: readonly (Done & { plan: Planned })[]): Promise<Back[]> {
  const base = (d: { plan: Planned }) => d.plan.first ?? d.plan
  const wrote = done.filter(d => ['complete', 'finish-rewatch'].includes(base(d).step.do))
  const films = await fetchMovieWatches(wrote.flatMap(d => (d.t.type === 'movie' ? [d.t.entry.id] : [])))
  const shows = new Map((await eachOf(wrote.filter(d => d.t.type === 'tv' && base(d).todo.length > 0), async d => {
    const now = new Set(base(d).todo.map(e => `${e.season}x${e.episode}`))
    return (await fetchWatchedEpisodes(d.t.entry.id)).filter(r => now.has(`${r.season_number}x${r.episode_number}`)).flatMap(r => (r.watches ?? []).filter(w => w.source === 'app').map(w => w.id))
  })).map(r => { if ('why' in r) throw new Error(r.why); return [r.item.t.key, r.ok] as const }))
  return done.map(d => {
    const changed = wrote.includes(d) && d.t.type === 'movie' ? watchChanges(base(d).watches, films.get(d.t.entry.id) ?? []) : { added: shows.get(d.t.key) ?? [], moved: [] }
    return { ...d, ...changed }
  })
}

async function putBack({ t, before, added, moved, taken }: Back): Promise<void> {
  if (taken) { await putMovieWatchesBack(t.entry.id, taken); return }
  for (let i = 0; i < added.length; i += 500) await deleteRows('media_watches', added.slice(i, i + 500))
  if (moved.length) await setWatchDates(moved.map(m => ({ ...m, target: { kind: 'movie' as const, movieEntryId: t.entry.id } })))
  // Last: a film whose only watch goes is put on the Wishlist by the database.
  await ('status' in before ? putStatusBack(t.type, t.entry.id, before) : patch(t, before))
}

const fromTrakt = { user_movie_entries: { trakt_note_id: null, trakt_note_text: null }, user_tv_entries: { trakt_note_id: null, trakt_note_text: null } }
const rowsWith = (t: ManyTitle) => (t.type === 'movie' ? 5 + (t.entry.watches?.length ?? 0) : 5 + 3 * (t.entry.tv_series.number_of_episodes ?? 500))

/**
 * The same change to several titles of the library: a status, Favorite, Remove. Each title goes through the rules of its
 * own page (statusRules.ts) and the writes behind it; the questions come once, the result is said once with its Undo, and
 * what failed is named with Retry. `ask` is the page's "when did you watch it?" sheet. `onDone` gets the keys it dealt with.
 */
export function useManyTitles({ ask, onDone }: { ask: ReturnType<typeof useWatchedWhenPrompt>['ask']; onDone: (keys: readonly string[]) => void }) {
  const qc = useQueryClient()
  const modal = useEntityModal()
  const trakt = !!useTraktStatus().data?.connected
  const traktWaits = useWatchesWaitForTrakt()
  // One mutation for whatever is to be written: the lists refresh once and Trakt is told once, however many titles.
  const run = useMutationWithFeedback<unknown, () => Promise<unknown>>({
    mutationKey: RUNNING, action: 'media_many', logPayload: false,
    silent: 'the run says its result once, with what failed',
    mutationFn: work => work(),
    invalidates: ['episodeWatched', 'media'],
    onSuccess: () => scheduleTraktSync(qc),
  })
  const look = useMutationWithFeedback<unknown, () => Promise<unknown>>({
    mutationKey: RUNNING, action: 'media_many_read', logPayload: false,
    silent: 'a read before the question; its failure is said by the hook',
    mutationFn: work => work(),
  })
  /** Every title of the run but the ones that failed. */
  const settle = (titles: readonly ManyTitle[], failed: readonly Failed[] = []) => onDone(titles.map(t => t.key).filter(k => !failed.some(f => f.t.key === k)))
  const doing = async <T,>(work: () => Promise<T>, by = run): Promise<T | undefined> => (await by.mutateAsync(work).catch(() => undefined)) as T | undefined

  /** Says what happened; Undo for all that was done, a Retry's included. */
  function say(line: string, back: readonly Back[], failed: readonly Failed[], retry: () => void) {
    if (failed.length > 0) void logError(`media_many: ${failed[0].why}`, { action: 'media_many', failed: failed.length, titles: failed.slice(0, 20).map(f => f.t.key) })
    const undo = back.length > 0 ? { label: 'Undo', onClick: () => { void undoAll(back) } } : undefined
    const again = failed.length > 0 ? { label: 'Retry', tip: `Retry ${nTitles(failed.length)}`, onClick: retry } : undefined
    offer(line, failed.length > 0 ? 'warning' : 'success', again ?? undo, again ? undo : undefined)
  }

  async function undoAll(back: readonly Back[]) {
    const bar = progress('Putting back', back.length)
    const results = await doing(() => eachOf(back, putBack, bar.at))
    bar.end()
    if (!results) return
    const failed = results.flatMap(r => ('why' in r ? [r] : []))
    if (failed.length === 0) { toast.success(`${nTitles(back.length)} as before`); return }
    offer(resultLine({ done: back.length > failed.length ? `${nTitles(back.length - failed.length)} as before` : null, failed: failed.map(f => ({ title: f.item.t.title, why: f.why })) }), 'warning', { label: 'Retry', onClick: () => { void undoAll(failed.map(f => f.item)) } })
  }

  /** Writes the planned ones, then says it. `earlier`: done before a Retry. */
  async function writeAll(titles: readonly ManyTitle[], plans: readonly Planned[], unread: readonly Failed[], when: WatchedWhen | null, words: string, left: { same: number; waits: number }, earlier: readonly Back[], retry: (failed: readonly Failed[], back: readonly Back[]) => void) {
    const bar = progress(words, plans.length)
    const out = await doing(async () => {
      const now = new Date().toISOString()
      const results = await eachOf(plans, p => write(p, when, now), bar.at)
      const done = results.flatMap(r => ('ok' in r ? [{ t: r.item.t, plan: r.item, ...asItWas(r.item) }] : []))
      const failed = results.flatMap((r): Failed[] => ('why' in r ? [{ t: r.item.t, why: r.why, again: r.item }] : []))
      // Without this read nobody knows which watches are this change's: then there is no Undo rather than a wrong one.
      return { done, failed, back: await waysBack(done).catch((e: Error) => { void logError(`media_many: no way back: ${e.message}`); return null }) }
    })
    bar.end()
    if (!out) return
    const failed = [...unread, ...out.failed], back = [...earlier, ...out.back ?? []], n = earlier.length + out.done.length
    const noUndo = !out.back && out.done.length > 0 && (earlier.length > 0 ? `no Undo for ${out.done.length} of them` : 'no Undo')
    say(resultLine({ done: n > 0 ? `${nTitles(n)} → ${words}` : null, noUndo, ...left, failed: failed.map(f => ({ title: f.t.title, why: f.why })) }), back, failed, () => retry(failed, back))
    settle(titles, failed)
  }

  async function setStatus(titles: readonly ManyTitle[], status: MediaStatus, label: string, given?: { when: WatchedWhen | null; earlier: readonly Back[]; first: ReadonlyMap<string, Planned> }): Promise<void> {
    const now = new Date().toISOString(), earlier = given?.earlier ?? [], first = given?.first ?? new Map<string, Planned>()
    /** Nothing more was written: what was done before a Retry is said again, with its Undo. */
    const sayAgain = (failed: readonly Failed[], left: { same?: number; waits?: number } = {}) => say(
      resultLine({ done: earlier.length > 0 ? `${nTitles(earlier.length)} → ${label}` : null, ...left, failed: failed.map(f => ({ title: f.t.title, why: f.why })) }),
      earlier, failed, () => { void setStatus(failed.map(f => f.t), status, label, given) })
    const reading = progress('Looking them up', titles.length)
    const read = await doing(() => plan(qc, titles, status, now, first, reading.at), look)
    reading.end()
    if (!read) { if (given) sayAgain(titles.map(t => ({ t, why: 'your library could not be read', again: null }))); return }
    const unread = read.flatMap((r): Failed[] => ('why' in r ? [{ t: r.item, why: r.why, again: first.get(r.item.key) ?? null }] : []))
    const all = read.flatMap(r => ('ok' in r ? [r.ok] : []))
    const same = all.filter(p => p.step.do === 'patch' && p.step.same && !landed(p))
    // Not watched takes watches off: a film whose watches wait for Trakt's dates is left as it is, as on its page.
    const waits = all.filter(p => p.step.do === 'not-watched' && waiting(p.watches, traktWaits))
    const plans = all.filter(p => !same.includes(p) && !waits.includes(p))
    const left = { same: same.length, waits: waits.length }
    if (plans.length === 0) {
      if (unread.length > 0 || earlier.length > 0) sayAgain(unread, left)
      else toast.info(waits.length > 0 ? resultLine({ done: null, ...left, failed: [] }) : `${titles.length === 1 ? 'It is' : 'All are'} ${label} already`)
      settle(titles, unread)
      return
    }

    let when = given?.when ?? null
    const films = plans.filter(p => p.t.type === 'movie' && (p.step.do === 'complete' || p.step.do === 'finish-rewatch')), shows = plans.filter(p => p.step.do === 'complete' && p.t.type === 'tv')
    if (!given && films.length + shows.length > 0) {
      const episodes = shows.reduce((n, p) => n + p.todo.length, 0), watches = films.length + episodes
      if (watches > MOST_WATCHES) { toast.warning(`That is ${num(watches)} watches; ${num(MOST_WATCHES)} at most at once. Select fewer shows.`, 8000); return }
      when = await toastsAside(() => ask({
        title: `${nTitles(films.length + shows.length)} → ${label}`, subtitle: 'When did you watch them?', releaseLabel: shows.length > 0 ? 'each its own' : 'each film’s own',
        note: `Writes ${num(watches)} ${watches === 1 ? 'watch' : 'watches'}${trakt ? ', sent to Trakt too' : ''}${shows.length > 0 ? `: ${films.length > 0 ? `${films.length} film${films.length === 1 ? '' : 's'} and ` : ''}every aired episode of ${shows.length} show${shows.length === 1 ? '' : 's'} not marked yet` : ''}. Undo takes these watches off again; a plan they close stays closed.`,
      }))
      if (!when) return
    }
    const cleared = plans.filter(p => p.step.do === 'not-watched')
    if (cleared.length > 0 && !given) {
      const n = cleared.reduce((sum, p) => sum + p.watches.length, 0)
      const ok = await toastsAside(() => modal.confirm({
        title: cleared.length === 1 ? `Mark “${cleared[0].t.title}” as not watched?` : `Mark ${cleared.length} films as not watched?`,
        message: `${names(cleared.map(p => p.t.title))}: ${label} removes ${n === 1 ? 'the watch' : `all ${n} watches`} here and EVERY play of them on Trakt — the ones the app doesn't know too.`,
        confirmLabel: 'Mark not watched', destructive: true,
      }))
      if (!ok) return
    }
    await writeAll(titles, plans, unread, when, label, left, earlier, (failed, back) => { void setStatus(failed.map(f => f.t), status, label, { when, earlier: back, first: new Map(failed.flatMap(f => (f.again ? [[f.t.key, f.again.first ?? f.again]] : []))) }) })
  }

  async function setFavorite(titles: readonly ManyTitle[], favorite: boolean, earlier: readonly Back[] = []): Promise<void> {
    const words = favorite ? 'Favourite' : 'Not favourite'
    const todo = titles.filter(t => !!t.entry.is_favorite !== favorite)
    const bar = progress(words, todo.length)
    const results = await doing(() => eachOf(todo, t => patch(t, { is_favorite: favorite }), bar.at))
    bar.end()
    if (!results) return
    const failed = results.flatMap((r): Failed[] => ('why' in r ? [{ t: r.item, why: r.why, again: null }] : []))
    const back = [...earlier, ...results.flatMap((r): Back[] => ('ok' in r ? [{ t: r.item, before: { is_favorite: !favorite }, added: [], moved: [] }] : []))]
    say(resultLine({ done: back.length > 0 ? `${nTitles(back.length)} → ${words}` : null, same: titles.length - todo.length, failed: failed.map(f => ({ title: f.t.title, why: f.why })) }), back, failed, () => { void setFavorite(failed.map(f => f.t), favorite, back) })
    settle(titles, failed)
  }

  /** `asked`: a Retry of what the question was about. */
  async function remove(titles: readonly ManyTitle[], earlier: { kept: readonly DeletedRows[]; count: number } = { kept: [], count: 0 }, asked = false): Promise<void> {
    // Titles with a watch that waits for Trakt's dates stay; a show's watches are read only while that can be.
    const checked = !traktWaits ? titles.map(t => ({ item: t, ok: false })) : await doing(async () => {
      const films = await fetchMovieWatches(titles.flatMap(t => (t.type === 'movie' ? [t.entry.id] : [])))
      return eachOf(titles, async t => (t.type === 'movie' ? waiting(films.get(t.entry.id), true) : (await fetchWatchedEpisodes(t.entry.id)).some(r => waiting(r.watches, true))))
    }, look) ?? (asked ? titles.map(t => ({ item: t, why: 'its watches could not be read' })) : undefined)
    if (!checked) return
    const free = checked.flatMap(c => ('ok' in c && !c.ok ? [c.item] : [])), unread = checked.flatMap((c): Failed[] => ('why' in c ? [{ t: c.item, why: c.why, again: null }] : []))
    const waits = checked.length - free.length - unread.length, wanted = [...free, ...unread.map(f => f.t)]
    if (free.length === 0 && unread.length === 0 && earlier.count === 0) { toast.info(resultLine({ done: null, waits, failed: [] })); return }
    if (!asked && free.length > 0) {
      if (!(await toastsAside(() => modal.confirm({
        title: `Remove ${wanted.length === 1 ? `“${wanted[0].title}”` : nTitles(wanted.length)} from your library?`,
        message: `${wanted.length > 1 ? `${names(wanted.map(t => t.title))}. ` : ''}${trakt ? 'Their watch history, ratings and watchlist entries are removed on Trakt too. ' : ''}Undo puts all of them back${trakt ? ', and their watches on Trakt again, each as a new play at its own date' : ''}.`,
        confirmLabel: 'Remove', destructive: true,
      })))) return
      asked = true
    }
    const groups = [...removeGroups(free.filter(t => t.type === 'movie'), rowsWith), ...removeGroups(free.filter(t => t.type === 'tv'), rowsWith)]
    const bar = progress('Removing', free.length)
    let through = 0
    // One after another: each call is a transaction of its own.
    const results = groups.length === 0 ? [] : await doing(() => eachOf(groups, async g => {
      const rows = await deleteRows(g[0].type === 'movie' ? 'user_movie_entries' : 'user_tv_entries', g.map(t => t.entry.id))
      bar.at(through += g.length)
      return rows
    }, undefined, 1))
    bar.end()
    if (!results) return
    const failed = [...unread, ...results.flatMap((r): Failed[] => ('why' in r ? r.item.map(t => ({ t, why: r.why, again: null })) : []))]
    const taken = results.flatMap(r => ('ok' in r && r.ok ? [r.ok] : [])), kept = [...earlier.kept, ...taken.filter(s => !s.too_big)]
    const count = earlier.count + taken.reduce((n, s) => n + s.deleted, 0)
    // Gone before this call (a try whose answer was lost, another device): what went with them is not known here.
    const gone = results.reduce((n, r) => n + ('ok' in r ? r.item.length - (r.ok?.deleted ?? 0) : 0), 0)
    if (failed.length > 0) void logError(`media_many_remove: ${failed[0].why}`, { action: 'media_many_remove', failed: failed.length, titles: failed.slice(0, 20).map(f => f.t.key) })
    const line = resultLine({
      done: count > 0 ? `${nTitles(count)} removed from the library` : null, noUndo: [taken.some(s => s.too_big) && 'too much of it to undo', gone > 0 && `${nTitles(gone)} gone already, no Undo`].filter(Boolean).join(' · ') || false,
      waits, failed: failed.map(f => ({ title: f.t.title, why: f.why })),
    })
    const undo = kept.length > 0 ? { label: 'Undo', onClick: () => { void restore(kept) } } : undefined
    const again = failed.length > 0 ? { label: 'Retry', tip: `Retry ${nTitles(failed.length)}`, onClick: () => { void remove(failed.map(f => f.t), { kept, count }, asked) } } : undefined
    offer(line, failed.length > 0 ? 'warning' : 'success', again ?? undo, again ? undo : undefined)
    settle(titles, failed)
  }

  /** All of them, in one Undo: every group with the same ids and its watches (their Trakt notes are made anew). */
  async function restore(snapshots: readonly DeletedRows[]) {
    const bar = progress('Putting back', snapshots.reduce((n, s) => n + s.deleted, 0))
    let n = 0
    const results = await doing(() => eachOf(snapshots, async s => {
      const answer = restoreAnswer(s, await restoreRows(s, fromTrakt))
      bar.at(n += s.deleted)
      return answer
    }, undefined, 1))
    bar.end()
    if (!results) return
    const failed = results.flatMap(r => ('why' in r ? [r] : [])), back = results.flatMap(r => ('ok' in r && typeof r.ok === 'string' ? [r.item] : []))
    const notes = results.flatMap(r => ('ok' in r ? [typeof r.ok === 'string' ? r.ok : r.ok.nothing] : [])).filter(Boolean)
    const line = [back.length > 0 && `${nTitles(back.reduce((sum, s) => sum + s.deleted, 0))} back`, ...new Set(notes), failed.length > 0 && `${nTitles(failed.reduce((sum, f) => sum + f.item.deleted, 0))} not yet: ${failed[0].why}`].filter(Boolean).join(' · ')
    if (failed.length > 0) offer(line, 'warning', { label: 'Retry', onClick: () => { void restore(failed.map(f => f.item)) } })
    else if (notes.length > 0) toast.warning(line)
    else toast.success(line)
  }

  return { setStatus, setFavorite, remove }
}

/** A result with something to press, long enough to read what failed. */
function offer(line: string, type: 'success' | 'warning', action?: ToastAction, extra?: ToastAction) {
  const closing = (a: ToastAction | undefined) => a && { ...a, onClick: () => { a.onClick(); useToastStore.getState().dismiss(id) } }
  const id = useToastStore.getState().show(line, type, action ? 10_000 : undefined, closing(action), closing(extra))
}
