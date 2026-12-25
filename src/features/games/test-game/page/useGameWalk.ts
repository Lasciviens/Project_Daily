import { useMemo, useState, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import type { TgGame } from '../testGameModel'
import { gridColumnCount } from '../../../../shared/list/useGridWindow'
import { gridStep, stepOrigin } from '../components/tgGridNav'

/**
 * One game of a list is a tab stop — the one the keys last stood on, else the first in the page — and the arrow keys,
 * Home and End walk from it: the next game is put into the page first (the list is windowed), then focused and shown.
 * Enter opens it, as a press does.
 */
export function useArrowWalk({ gridRef, games, from, to, bring, oneColumn = false }: {
  gridRef: RefObject<HTMLElement | null>; games: readonly TgGame[]
  /** What is in the page (useGridWindow). */
  from: number; to: number
  bring: (index: number) => void; oneColumn?: boolean
}) {
  const [at, setAt] = useState<string | null>(null)
  const here = useMemo(() => games.slice(from, to), [games, from, to])
  const stop = here.some(g => g.id === at) ? at : here[0]?.id
  const onFocus = (e: FocusEvent<HTMLElement>) => { setAt(e.target.closest<HTMLElement>('[data-game-id]')?.dataset.gameId ?? null) }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    // The column count is whatever auto-fill laid out at this width.
    const next = gridStep(e.key, stepOrigin(e.target, games, -1), games.length - 1, oneColumn ? 1 : gridColumnCount(gridRef.current))
    if (next == null) return
    e.preventDefault()
    bring(next)
    const card = gridRef.current?.querySelector<HTMLElement>(`[data-game-id="${CSS.escape(games[next].id)}"]`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest' })
  }
  return { here, stop, onFocus, onKeyDown }
}
