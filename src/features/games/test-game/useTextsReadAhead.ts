import { useEffect, useRef, useState, type RefObject } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { aheadStoreQuery, readGameTextsAhead, startGameTexts } from '../hooks/gameTexts'
import type { TgGame } from './testGameModel'

/** A game's card in any view: the cover grid, the list, a queue row. */
const CARD = '[data-game-id], [data-queue-id]'
const idOf = (el: Element) => el.getAttribute('data-game-id') ?? el.getAttribute('data-queue-id') ?? ''
/** How long the view must rest (after it is drawn, a scroll, a filter) before the games on screen are read ahead. */
const SETTLE_MS = 250
/** After a press the read-ahead waits this long instead: the detail is opening. */
const AFTER_PRESS_MS = 900
/** A quiet moment is waited for at most this long: a busy page (covers arriving after a scroll) would starve the read-ahead. */
const IDLE_WAIT_MS = 200
const idle = (run: () => void): (() => void) => {
  if (typeof requestIdleCallback === 'function') { const id = requestIdleCallback(run, { timeout: IDLE_WAIT_MS }); return () => cancelIdleCallback(id) }
  const id = window.setTimeout(run, 0) // Safari has no requestIdleCallback
  return () => window.clearTimeout(id)
}

/**
 * Opening a game shows its description at once (lead, 24.12.2026), though a list row holds only the first
 * character of it: the words are read ahead (hooks/gameTexts.ts).
 *  - A press, a focus or a selection of a card starts that game's read — before the click that opens it (this hook,
 *    on the page).
 *  - When the view has rested for a moment, the texts of the games now on screen are read in one request (at most
 *    30 games; never one without long texts or one already read). Again after a scroll or a filter change
 *    (useReadOnScreen, on each list).
 * Never before the list is drawn, never while the page is in the background, nothing kept on the device.
 * Returns the ref for the page's root element.
 */
export function useTextsReadAhead({ games, active, selected }: {
  games: TgGame[]
  /** A screen that shows games, its library loaded. */
  active: boolean
  /** The selected game (arrow keys walk the selection before anything opens). */
  selected: TgGame | null
}): (el: HTMLElement | null) => void {
  const qc = useQueryClient()
  // Watching the store keeps it for as long as the page is open (it is dropped the moment nothing watches it).
  useQuery(aheadStoreQuery(qc))
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const rows = useRef(new Map<string, TgGame>())
  useEffect(() => { rows.current = new Map(games.map(g => [g.id, g])) }, [games])

  useEffect(() => {
    if (!root || !active) return
    const start = (e: Event) => {
      const card = e.target instanceof Element ? e.target.closest(CARD) : null
      const row = card ? rows.current.get(idOf(card)) : undefined
      if (row) startGameTexts(qc, row)
    }
    root.addEventListener('pointerdown', start, { capture: true, passive: true })
    root.addEventListener('focusin', start)
    return () => { root.removeEventListener('pointerdown', start, { capture: true }); root.removeEventListener('focusin', start) }
  }, [root, active, qc])

  useEffect(() => { if (active && selected) startGameTexts(qc, selected) }, [active, selected, qc])

  return setRoot
}

/** Reads ahead the texts of the games of a list that are on screen, once the view rests. */
export function useReadOnScreen({ root: rootRef, games, active, listKey }: {
  root: RefObject<HTMLElement | null>
  games: readonly TgGame[]
  /** The list is drawn (its library loaded). */
  active: boolean
  /** Changes when the list is a different list. */
  listKey: string
}): void {
  const qc = useQueryClient()
  const rows = useRef(new Map<string, TgGame>())
  useEffect(() => { rows.current = new Map(games.map(g => [g.id, g])) }, [games])
  useEffect(() => {
    const root = rootRef.current
    // The list scrolls in the app's <main>, above the page.
    const scroller = root?.closest('[data-app-scroller]')
    if (!root || !scroller || !active || games.length === 0) return
    let timer = 0
    let cancelIdle = () => {}
    let watcher: IntersectionObserver | null = null
    const run = () => {
      if (document.visibilityState !== 'visible') return
      // Which cards are on screen is asked of the browser's own bookkeeping (one answer for all of them, at its
      // next frame), never by measuring: a card off screen is inside a subtree the browser skips
      // (content-visibility), and measuring it — or hit-testing the page — lays out what was skipped.
      watcher?.disconnect()
      const io = watcher = new IntersectionObserver(entries => {
        io.disconnect()
        const seen: TgGame[] = []
        for (const e of entries) {
          const row = e.isIntersecting ? rows.current.get(idOf(e.target)) : undefined
          if (row) seen.push(row)
        }
        void readGameTextsAhead(qc, seen)
      })
      for (const card of root.querySelectorAll(CARD)) io.observe(card)
    }
    const schedule = (e?: Event) => {
      window.clearTimeout(timer)
      cancelIdle()
      watcher?.disconnect()
      timer = window.setTimeout(() => { cancelIdle = idle(run) }, e?.type === 'pointerdown' ? AFTER_PRESS_MS : SETTLE_MS)
    }
    schedule()
    scroller.addEventListener('scroll', schedule, { passive: true })
    // A press is about to open a game: the read-ahead waits again, so it never competes with the detail opening.
    root.addEventListener('pointerdown', schedule, { capture: true, passive: true })
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      cancelIdle()
      watcher?.disconnect()
      scroller.removeEventListener('scroll', schedule)
      root.removeEventListener('pointerdown', schedule, { capture: true })
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [rootRef, active, listKey, games, qc])
}
