import { useCallback, useEffect, useRef } from 'react'
import { openGame } from '../../openGame'
import type { TgGame } from '../testGameModel'

/** Opens a game of the list on screen: the popup's previous / next walk the list as it stands then. Stable, so no cover is drawn again for it. */
export function useOpenFromList(games: readonly TgGame[]): (id: string) => void {
  const list = useRef(games)
  useEffect(() => { list.current = games }, [games])
  return useCallback((id: string) => openGame(id, () => list.current.map(g => g.id)), [])
}
