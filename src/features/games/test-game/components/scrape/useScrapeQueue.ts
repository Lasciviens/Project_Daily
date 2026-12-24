import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { ScrapeQuotaError } from '../../../scraper/ssApi'
import { SS_KEYS, useAfterScrapeWrite, useApplyBatch, useFindBatch, useScrapePrefs } from '../../../scraper/useScrape'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import {
  absorbFinds, acceptPick, batchItems, beginStep, currentMatches, dropUnwanted, findAnswered, findFailed, finishQueue, nextStep, pauseQueue,
  pruneQueue, reconcileSaves, rejectPick, resumeQueue, retryFailed, saveAnswered, saveFailed, saveRefused, startQueue, withRejected,
  type BatchFilter, type ScrapeQueue,
} from './tgScrapeQueueModel'

// One pump for the whole app: a second "Fix all" card (a remount, a layout
// switch) joins the run instead of starting a second line of calls.
let pumping = false

const without = <T,>(rec: Record<string, T>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(rec).filter(([id]) => !ids.includes(id)))

/**
 * Runs the "Fix all" queue: one call to the function at a time — look up the
 * next 10, save what is sure (at most 5 a call), again — until the list is
 * done, the owner pauses, or the function refuses at the day's allowance.
 * Every decision is tgScrapeQueueModel.ts's; this only sends and files the answers.
 * The run lives in a store, so an answer still lands after the card is gone;
 * leaving the card (`active` false, unmount, the tab closing) pauses the run
 * after the call in flight.
 */
export function useScrapeQueue(games: TgGame[], loading: boolean, active: boolean) {
  const queue = useScrapeQueueStore(s => s.queue)
  const rejected = useScrapeQueueStore(s => s.rejected)
  const find = useFindBatch().mutateAsync
  const apply = useApplyBatch().mutateAsync
  const refreshAfter = useAfterScrapeWrite()
  const qc = useQueryClient()
  const { prefs } = useScrapePrefs()
  const live = useRef({ games, regions: prefs.regions, refreshAfter })
  useEffect(() => { live.current = { games, regions: prefs.regions, refreshAfter } })

  const pump = useCallback(async () => {
    if (pumping) return
    pumping = true
    const Q = useScrapeQueueStore.getState
    const file = (fn: (q: ScrapeQueue) => ScrapeQueue) => Q().update(q => (q ? fn(q) : q))
    const mark = (ids: string[], what: 'find' | 'save' | null) => useTestGameStore.getState().updateScrapeBatch(b => {
      const f = { ...b.inFlight }
      for (const id of ids) { if (what) f[id] = what; else delete f[id] }
      return { inFlight: f }
    })
    const wrote: string[] = []
    try {
      for (;;) {
        const q = Q().queue
        const step = q ? nextStep(q, Date.now()) : null
        if (!q || !step) break
        if (step.kind === 'done') { file(finishQueue); break }
        const { games: lib, regions } = live.current
        if (step.kind === 'find') {
          if (!lib.length) { file(x => findFailed(x, 'The library is not loaded')); break }
          const batch = useTestGameStore.getState().scrapeBatch
          const byHand = new Set(Object.keys(batch.saved).filter(id => batch.saved[id].outcome === 'applied'))
          const checked = dropUnwanted(q, step.ids, lib, byHand)
          // A lookup made by hand in this session cost its request already: it joins the run as it is.
          const have = checked.ids.filter(id => batch.found[id] && batch.found[id].outcome !== 'error')
          const ids = checked.ids.filter(id => !have.includes(id))
          const matched = currentMatches(lib)
          const next = have.length ? absorbFinds(checked.queue, have.map(id => batch.found[id]), regions, matched) : checked.queue
          if (have.length) useTestGameStore.getState().updateScrapeBatch(b => ({ found: without(b.found, have), ticked: without(b.ticked, have) }))
          if (!ids.length) {
            if (next === q) break
            Q().update(next)
            continue
          }
          Q().update(beginStep(next, { kind: 'find', ids }))
          mark(ids, 'find')
          try {
            const r = await find(ids)
            file(x => findAnswered(x, ids, r, regions, matched))
          } catch (e) {
            file(x => findFailed(x, (e as Error).message))
          } finally { mark(ids, null) }
        } else {
          const ids = step.items.map(s => s.item.game_id)
          Q().update(beginStep(q, step))
          mark(ids, 'save')
          try {
            const r = await apply({ items: batchItems(step.items), runId: q.runId })
            file(x => saveAnswered(x, r))
            wrote.push(...r.results.filter(x => x.outcome === 'applied').map(x => x.game_id))
          } catch (e) {
            const refused = e instanceof ScrapeQuotaError
            file(x => (refused ? saveRefused(x, (e as Error).message) : saveFailed(x, (e as Error).message)))
            // They may have landed all the same: the refreshed library settles them (reconcileSaves).
            if (!refused) wrote.push(...ids)
          } finally { mark(ids, null) }
        }
      }
    } finally {
      pumping = false
      // One library refresh when the run rests, not one per round.
      if (wrote.length) live.current.refreshAfter(wrote)
      void qc.invalidateQueries({ queryKey: SS_KEYS.noMatches })
    }
  }, [find, apply, qc])

  const update = useScrapeQueueStore(s => s.update)
  const setRejected = useScrapeQueueStore(s => s.setRejected)
  const change = useCallback((fn: (q: ScrapeQueue) => ScrapeQueue) => update(q => (q ? fn(q) : q)), [update])

  // Leaving pauses: Many games off screen, the Scrape page left, the tab closing.
  useEffect(() => { if (!active) change(q => pauseQueue(q, 'left')) }, [active, change])
  useEffect(() => {
    const leave = () => useScrapeQueueStore.getState().update(q => (q ? pauseQueue(q, 'left') : q))
    window.addEventListener('pagehide', leave)
    return () => { window.removeEventListener('pagehide', leave); leave() }
  }, [])
  // A reload cuts the call in flight off BEFORE pagehide: paused first, that
  // failure reads as "you left", not as an error. Listened to only while a run
  // is running (a standing beforeunload listener costs the back/forward cache).
  const running = queue?.status === 'running'
  useEffect(() => {
    if (!running) return
    const leave = () => useScrapeQueueStore.getState().update(q => (q ? pauseQueue(q, 'left') : q))
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [running])

  // The library settles what the run could not know: a game that is gone, a
  // pick answered from One game meanwhile, a save nobody heard back from.
  useEffect(() => {
    if (loading || !games.length) return
    change(q => reconcileSaves(pruneQueue(q, games), games))
  }, [games, loading, change])

  return {
    queue,
    rejected,
    start: (ids: string[], filter: BatchFilter, system: string) => {
      if (!ids.length || useScrapeQueueStore.getState().queue) return
      // Asked about again on purpose: no longer "None of these".
      if (rejected.some(id => ids.includes(id))) setRejected(rejected.filter(id => !ids.includes(id)))
      update(startQueue(ids, { runId: crypto.randomUUID(), filter, system, now: Date.now() }))
      void pump()
    },
    pause: () => change(q => pauseQueue(q, 'owner')),
    resume: () => { change(resumeQueue); void pump() },
    close: () => update(null),
    accept: (gameId: string) => { change(q => acceptPick(q, gameId)); void pump() },
    reject: (gameId: string) => { change(q => rejectPick(q, gameId)); setRejected(withRejected(rejected, gameId)) },
    retry: () => { change(retryFailed); void pump() },
  }
}
