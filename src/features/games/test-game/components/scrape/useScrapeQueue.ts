import { useEffect, useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { applyBatchAnswer, findBatch } from '../../../scraper/ssApi'
import { SS_KEYS, useAfterScrapeWrite, useScrapePrefs } from '../../../scraper/useScrape'
import { useMutationWithFeedback } from '../../../../../shared/hooks/useMutationWithFeedback'
import { toast } from '../../../../../app/store'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import {
  AWAY, absorbFinds, acceptPick, batchItems, beginStep, canContinue, currentMatches, dropUnwanted, findAnswered, findFailed, finishQueue,
  nextStep, pauseQueue, pruneQueue, queueBadge, recheckLimbo, reconcileSaves, rejectPick, restorePick, resumeQueue, retryFailed,
  saveAnswered, saveFailed, saveRefused, startQueue, withRejected,
  type BatchFilter, type FindAnswer, type QueueSending, type SaveAnswer, type ScrapeQueue,
} from './tgScrapeQueueModel'

// "Fix all" in the app (owner, 23.12.2026, the option picked: "In the app
// (Recommended) — Runs while the Games page is open, and you see the progress.
// Simple and quick to build. It pauses when you leave and continues when you
// come back."). One runner for the whole Games page (TgScrapeQueueRunner
// mounts it): it sends one call to the function at a time — look up the next
// 10, save what is sure (at most 5 a call), again — and every decision is
// tgScrapeQueueModel.ts's. The run lives in a store, so an answer still lands
// after a screen is gone.

/** A call the system cut off while the run had paused itself (the app in the background, the page closing): no error to report. */
const CUT_OFF = { status: 'cut_off' } as const
const cutOff = () => !!useScrapeQueueStore.getState().queue?.step?.away

/** What the pump needs from React; set while the runner is mounted. */
interface RunnerDeps {
  find: (ids: string[]) => Promise<FindAnswer | typeof CUT_OFF>
  save: (v: { items: QueueSending[]; runId: string }) => Promise<(SaveAnswer & { status: 'ok' | 'quota_exhausted'; message?: string }) | typeof CUT_OFF>
  refreshAfter: (ids: string[]) => void
  qc: QueryClient
  games: TgGame[]
  regions: string[]
}
let deps: RunnerDeps | null = null
// One pump for the whole app: a second start joins the run instead of opening a second line of calls.
let pumping = false

const Q = useScrapeQueueStore.getState
const file = (fn: (q: ScrapeQueue) => ScrapeQueue) => Q().update(q => (q ? fn(q) : q))
const without = <T,>(rec: Record<string, T>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(rec).filter(([id]) => !ids.includes(id)))
const mark = (ids: string[], what: 'find' | 'save' | null) => useTestGameStore.getState().updateScrapeBatch(b => {
  const f = { ...b.inFlight }
  for (const id of ids) { if (what) f[id] = what; else delete f[id] }
  return { inFlight: f }
})
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Saves made by hand in One game since the run began, and whether a One game search or save is out right now. */
function byHand(qc: QueryClient, since: number) {
  const applies = qc.getMutationCache().findAll({ mutationKey: SS_KEYS.applyByHand })
  const saved = new Set<string>()
  for (const m of applies) {
    const id = (m.state.variables as { game_id?: unknown } | undefined)?.game_id
    if (typeof id === 'string' && m.state.status !== 'error' && m.state.submittedAt >= since) saved.add(id)
  }
  const batch = useTestGameStore.getState().scrapeBatch
  for (const id of Object.keys(batch.saved)) if (batch.saved[id].outcome === 'applied') saved.add(id)
  const busy = qc.isMutating({ mutationKey: SS_KEYS.applyByHand }) + qc.isMutating({ mutationKey: SS_KEYS.searchByHand }) > 0
  return { saved, busy }
}

/**
 * Works the run off until nothing is left to start: the list is done, the
 * run is paused or stopped, or it has no runner (Games is not on screen).
 */
export async function pumpQueue(): Promise<void> {
  if (pumping || !deps) return
  pumping = true
  const wrote: string[] = []
  try {
    for (;;) {
      const d = deps
      if (!d || !Q().queue) break
      // The account's parallel requests: a search or save made by hand in One game goes first.
      for (let i = 0; i < 600 && byHand(d.qc, 0).busy; i++) await wait(200)
      // A game the owner saved by hand meanwhile is no longer the run's — checked before every call.
      const hand = byHand(d.qc, Q().queue?.startedAt ?? 0)
      if (d.games.length) file(q => reconcileSaves(pruneQueue(q, d.games, hand.saved), d.games))
      const q = Q().queue
      const step = q ? nextStep(q, Date.now()) : null
      if (!q || !step) break
      if (step.kind === 'done') { file(finishQueue); break }
      if (step.kind === 'find') {
        if (!d.games.length) { file(x => findFailed(x, 'The library is not loaded')); break }
        const batch = useTestGameStore.getState().scrapeBatch
        const checked = dropUnwanted(q, step.ids, d.games, hand.saved)
        // A lookup made by hand in this session cost its request already: it joins the run as it is.
        const have = checked.ids.filter(id => batch.found[id] && batch.found[id].outcome !== 'error')
        const ids = checked.ids.filter(id => !have.includes(id))
        const matched = currentMatches(d.games)
        const next = have.length ? absorbFinds(checked.queue, have.map(id => batch.found[id]), d.regions, matched) : checked.queue
        if (have.length) useTestGameStore.getState().updateScrapeBatch(b => ({ found: without(b.found, have), ticked: without(b.ticked, have) }))
        if (!ids.length) {
          if (next === q) break
          Q().update(next)
          continue
        }
        Q().update(beginStep(next, { kind: 'find', ids }))
        mark(ids, 'find')
        try {
          const r = await d.find(ids)
          file(x => (r.status === 'cut_off' ? findFailed(x, '') : findAnswered(x, ids, r, d.regions, matched)))
        } catch (e) {
          file(x => findFailed(x, (e as Error).message))
        } finally { mark(ids, null) }
      } else {
        const ids = step.items.map(s => s.item.game_id)
        Q().update(beginStep(q, step))
        mark(ids, 'save')
        try {
          const r = await d.save({ items: step.items, runId: q.runId })
          // Cut off: its games may have landed all the same — the refreshed library settles them (reconcileSaves).
          if (r.status === 'cut_off') { file(x => saveFailed(x, '')); wrote.push(...ids); continue }
          if (r.status === 'quota_exhausted') { file(x => saveRefused(x, r.message ?? '')); continue }
          file(x => saveAnswered(x, r))
          const applied = new Set(r.results.filter(x => x.outcome === 'applied').map(x => x.game_id))
          wrote.push(...applied)
          // A pick the owner accepted says its result (the sure ones are the run's own, counted on the card).
          for (const s of step.items) {
            if (s.pick && applied.has(s.item.game_id)) toast.success(`Saved ${d.games.find(g => g.id === s.item.game_id)?.title ?? s.pick.title}`)
          }
        } catch (e) {
          file(x => saveFailed(x, (e as Error).message))
          wrote.push(...ids)
        } finally { mark(ids, null) }
      }
    }
  } finally {
    pumping = false
    const d = deps
    // One library refresh when the run rests, not one per round.
    if (wrote.length) d?.refreshAfter(wrote)
    void d?.qc.invalidateQueries({ queryKey: SS_KEYS.noMatches })
  }
}

/** What the Fix all card's buttons do. */
export const queueActions = {
  start: (ids: string[], filter: BatchFilter, system: string) => {
    if (!ids.length || Q().queue) return
    // Asked about again on purpose: no longer "None of these".
    const { rejected, setRejected, update } = Q()
    if (rejected.some(id => ids.includes(id))) setRejected(rejected.filter(id => !ids.includes(id)))
    update(startQueue(ids, { runId: crypto.randomUUID(), filter, system, now: Date.now() }))
    void pumpQueue()
  },
  pause: () => file(q => pauseQueue(q, 'owner')),
  resume: () => { file(resumeQueue); void pumpQueue() },
  close: () => Q().update(null),
  accept: (gameId: string) => { file(q => acceptPick(q, gameId)); void pumpQueue() },
  /** "None of these": nothing is saved, the answer is remembered — and says so, with its Undo. */
  reject: (gameId: string) => {
    const pick = Q().queue?.picks.find(p => p.game_id === gameId)
    if (!pick) return
    file(q => rejectPick(q, gameId))
    Q().setRejected(withRejected(Q().rejected, gameId))
    toast.undo('Left as it is', () => {
      file(q => restorePick(q, pick))
      Q().setRejected(Q().rejected.filter(id => id !== gameId))
    })
  },
  retry: () => { file(retryFailed); void pumpQueue() },
  recheck: () => { file(recheckLimbo); void pumpQueue() },
}

/** Is the app on screen? (Hidden: another app in front, the screen locked, the tab in the background, the page closing.) */
function subscribeVisible(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange)
  window.addEventListener('pagehide', onChange)
  window.addEventListener('pageshow', onChange)
  return () => {
    document.removeEventListener('visibilitychange', onChange)
    window.removeEventListener('pagehide', onChange)
    window.removeEventListener('pageshow', onChange)
  }
}
const isVisible = () => document.visibilityState !== 'hidden'

/**
 * The Games page's one runner. While it is mounted (Games is open) and the
 * app is on screen, a run goes on in every section; it pauses itself — after
 * the call in flight — when Games is left, the app goes to the background or
 * the screen locks, and while One game is open (its search and save use the
 * same few parallel requests), and goes on by itself when that is over. A
 * press on Pause, a stop and a reload wait for Resume. While it runs the
 * screen is kept awake where the browser can (no prompt; a refusal is fine).
 */
export function useScrapeQueueRunner(games: TgGame[], loading: boolean) {
  const queue = useScrapeQueueStore(s => s.queue)
  // The run's own two calls. A failure is toasted and logged like any other — except a call the system cut off
  // while the run had already paused itself: that is a pause, and answers CUT_OFF instead of throwing.
  const find = useMutationWithFeedback({
    action: 'screenscraper_fix_all_find',
    silent: 'a lookup: the Fix all card shows what it found',
    mutationFn: async (ids: string[]) => { try { return await findBatch(ids) as FindAnswer } catch (e) { if (cutOff()) return CUT_OFF; throw e } },
  }).mutateAsync
  const save = useMutationWithFeedback({
    action: 'screenscraper_fix_all_save',
    silent: 'the Fix all card counts each save; an accepted pick is toasted by the run',
    mutationFn: async ({ items, runId }: { items: QueueSending[]; runId: string }) => {
      try { return await applyBatchAnswer(batchItems(items), runId) } catch (e) { if (cutOff()) return CUT_OFF; throw e }
    },
    onSuccess: (r, v) => { if (r.status === 'ok') for (const s of v.items) void qc.invalidateQueries({ queryKey: SS_KEYS.game(s.item.game_id) }) },
  }).mutateAsync
  const refreshAfter = useAfterScrapeWrite()
  const qc = useQueryClient()
  const { prefs } = useScrapePrefs()
  const visible = useSyncExternalStore(subscribeVisible, isVisible, () => true)
  const oneGame = useTestGameStore(s => s.section === 'scrape' && s.scrapeMode === 'search')
  const setScrapeRun = useTestGameStore(s => s.setScrapeRun)

  useEffect(() => {
    deps = { find, save, refreshAfter, qc, games, regions: prefs.regions }
  })
  useEffect(() => () => {
    // Games is left: the run pauses after the call in flight, and goes on when Games is back.
    deps = null
    file(q => pauseQueue(q, 'away', AWAY.games))
  }, [])

  // Pauses by itself, and goes on by itself — only from its own pause.
  const blocked = !visible ? AWAY.hidden : oneGame ? AWAY.oneGame : null
  useEffect(() => {
    if (blocked) { file(q => pauseQueue(q, 'away', blocked)); return }
    file(q => (canContinue(q) ? resumeQueue(q) : q))
    void pumpQueue()
  }, [blocked])

  // A reload cuts the call in flight off BEFORE pagehide: paused first, that
  // failure reads as a pause, not as an error. Listened to only while a run
  // is running (a standing beforeunload listener costs the back/forward cache).
  const running = queue?.status === 'running'
  useEffect(() => {
    if (!running) return
    const leave = () => file(q => pauseQueue(q, 'away', AWAY.hidden))
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [running])

  // A run of a few hundred games outlasts the screen's own timer.
  useEffect(() => {
    if (!running || !visible || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let over = false
    navigator.wakeLock.request('screen').then(l => { if (over) void l.release().catch(() => undefined); else lock = l }, () => undefined)
    return () => { over = true; void lock?.release().catch(() => undefined) }
  }, [running, visible])

  // The library settles what the run could not know: a game that is gone, a
  // game saved from One game meanwhile, a save nobody heard back from.
  useEffect(() => {
    if (loading || !games.length) return
    file(q => reconcileSaves(pruneQueue(q, games, byHand(qc, q.startedAt).saved), games))
  }, [games, loading, qc])

  // The run on the navigation's Scrape entry.
  useEffect(() => { setScrapeRun(queueBadge(queue)) }, [queue, setScrapeRun])
  useEffect(() => () => setScrapeRun(null), [setScrapeRun])
}

