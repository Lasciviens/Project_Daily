import { useMemo, useState } from 'react'
import { useGameTexts } from '../hooks/useGames'
import { hasText, type GameTexts } from '../types'
import { useTestGameStore } from './testGameStore'
import type { TgGame } from './testGameModel'

/** A text's place in the picked game's row while its words are read for the first time: never its first character. */
const READING = '…'

/**
 * The library as the Scrape page gets it. That page puts the picked game's own description beside
 * ScreenScraper's (`fieldRows` reads the row), and a list row holds only a long text's first character — so the
 * picked game's row carries its texts whole here (useGameTexts; usually read before the game is picked).
 *
 * The picked game is always in the list, and always the same game: while its texts are read again — a save just
 * gave it a description, an Undo took one away — the row keeps the texts it was last served with, so the review
 * that shows "Saved · Undo" never sees its game leave and come back. Only on the very first read of a game is a
 * text's place held by "…". A read that fails leaves the row like that and is reported (`failed`, `retry`): the
 * page above says so, the Scrape page itself stays. Every other row is the list's own.
 */
export function useScrapeGames(games: TgGame[], active: boolean): { games: TgGame[]; failed: boolean; retry: () => void } {
  const targetId = useTestGameStore(s => s.scrapeTargetId)
  const target = useMemo(() => (active && targetId ? games.find(g => g.id === targetId) ?? null : null), [active, targetId, games])
  const { texts, ready, failed, retry } = useGameTexts(target)
  // The texts the picked game's row was last served with (state adjusted while rendering, as React allows).
  const [served, setServed] = useState<{ id: string; texts: GameTexts } | null>(null)
  if (target && ready && (served?.id !== target.id || served.texts !== texts)) setServed({ id: target.id, texts })
  return useMemo(() => {
    if (!target) return { games, failed: false, retry }
    const last = served?.id === target.id ? served.texts : null
    const shown: GameTexts = ready ? texts : last ?? {
      description: hasText(target.description) ? READING : null,
      storyline: hasText(target.storyline) ? READING : null,
    }
    return { games: games.map(g => (g === target ? { ...g, ...shown } : g)), failed, retry }
  }, [games, target, texts, ready, failed, retry, served])
}
