import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import type { UseQueryResult } from '@tanstack/react-query'
import { useGameDetail, useGameTexts, usePlayQueue, type OpenedTexts } from '../hooks/useGames'
import { textsOf } from '../api/gameColumns'
import { deriveGames, queueRanks, type TgGame } from '../test-game/testGameModel'
import { useTestGameLibrary } from '../test-game/useTestGameLibrary'

export interface OpenedGame {
  game: TgGame | null
  /** Its description and storyline, whole. */
  texts: OpenedTexts
  /** The library as this device holds it, for what relates a game to the rest (its series, "In library"). */
  games: readonly TgGame[]
  /** Its place in the Play Queue, as the Queue tab numbers it. */
  rank: number | null
  /** The game's own read, for the loading and the "no longer there" state. */
  query: UseQueryResult<unknown>
}

/**
 * The game a popup shows, by its id. On the Games page it is the library's own row — there at once, and changed with it.
 * From any other page the game is read by its id (the whole library is not): what the device still holds of the library
 * shows until that answer is here, and the newer of the two is what counts.
 */
export function useOpenedGame(id: string): OpenedGame {
  const onPage = useLocation().pathname === '/games'
  const { games } = useTestGameLibrary(false)
  const row = useMemo(() => games.find(g => g.id === id) ?? null, [games, id])
  const query = useGameDetail(onPage && row ? null : id)
  const record = query.data ?? null

  const game = useMemo(() => {
    if (!record || (row && (row.updated_at ?? '') > (record.updated_at ?? ''))) return row
    // Whether a Steam app is a game at all is the library's knowledge (Steam's store types): kept from its row.
    const types = row?.steamAppId != null && row.notAGame ? new Map([[row.steamAppId, 'tool']]) : undefined
    return deriveGames([record], types)[0] ?? null
  }, [record, row])

  const read = useGameTexts(onPage ? row : null)
  const { isError, failureCount, refetch } = query
  const texts = useMemo((): OpenedTexts => (onPage && row ? read : {
    texts: textsOf(record), ready: record != null, failed: !record && (isError || failureCount > 0), retry: () => { void refetch() },
  }), [onPage, row, read, record, isError, failureCount, refetch])

  const queue = usePlayQueue(!onPage).data
  const rank = useMemo(() => {
    if (onPage) return queueRanks(games as TgGame[]).get(id) ?? null
    const at = queue?.findIndex(q => q.id === id) ?? -1
    return at < 0 ? null : at + 1
  }, [onPage, games, queue, id])

  return { game, texts, games, rank, query }
}
