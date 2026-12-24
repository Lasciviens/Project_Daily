import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import type { TgGame } from '../testGameModel'
import { gridColumnCount, gridStep, stepOrigin } from '../components/tgGridNav'
import { scrollerOf } from './useScreenScroll'

const cardOf = (grid: HTMLElement | null, id: string) => grid?.querySelector<HTMLElement>(`[data-game-id="${CSS.escape(id)}"]`) ?? null

/** Brings the selected game onto the screen when it was picked elsewhere (Random, a Stats row) and is nowhere on it. */
export function useRevealSelected({ gridRef, games, selectedId, bring }: {
  gridRef: RefObject<HTMLElement | null>; games: readonly TgGame[]; selectedId: string | null; bring: (index: number) => void
}) {
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (!selectedId) { done.current = null; return }
    if (done.current === selectedId) return
    const index = games.findIndex(g => g.id === selectedId)
    if (index < 0) return
    done.current = selectedId
    const frame = requestAnimationFrame(() => {
      if (!cardOf(gridRef.current, selectedId)) bring(index)
      const card = cardOf(gridRef.current, selectedId)
      const main = scrollerOf(card)
      if (!card || !main) return
      const c = card.getBoundingClientRect(), m = main.getBoundingClientRect()
      if (c.bottom < m.top + 40 || c.top > m.bottom - 40) card.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [gridRef, games, selectedId, bring])
}

/** The arrow keys, Home and End over a windowed list: the next game is put into the page first, then focused and shown. */
export function useArrowWalk({ gridRef, games, selectedId, onSelect, bring, oneColumn = false }: {
  gridRef: RefObject<HTMLElement | null>; games: readonly TgGame[]; selectedId: string | null; onSelect: (id: string) => void
  bring: (index: number) => void; oneColumn?: boolean
}) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const at = selectedId ? games.findIndex(g => g.id === selectedId) : -1
    // The column count is whatever auto-fill laid out at this width.
    const next = gridStep(e.key, stepOrigin(e.target, games, at), games.length - 1, oneColumn ? 1 : gridColumnCount(gridRef.current))
    if (next == null) return
    e.preventDefault()
    bring(next)
    if (next !== at) onSelect(games[next].id)
    const card = cardOf(gridRef.current, games[next].id)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest' })
  }
}
