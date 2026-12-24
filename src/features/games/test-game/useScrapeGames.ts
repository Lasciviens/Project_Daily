import { useMemo } from 'react'
import { useGameTexts } from '../hooks/useGames'
import { useTestGameStore } from './testGameStore'
import type { TgGame } from './testGameModel'

/**
 * The library as the Scrape page gets it. That page puts the picked game's own description beside
 * ScreenScraper's (`fieldRows` reads the row), and a list row holds only a long text's first character — so the
 * picked game's row carries its texts whole here, read when the game is picked (useGameTexts). Until they land
 * the game is left out and the list counts as loading: the Scrape page already waits for a picked game that has
 * not arrived, so a review never opens on a first character. Every other row is the list's own.
 */
export function useScrapeGames(games: TgGame[], active: boolean): { games: TgGame[]; loading: boolean; failed: boolean; retry: () => void } {
  const targetId = useTestGameStore(s => s.scrapeTargetId)
  const target = useMemo(() => (active && targetId ? games.find(g => g.id === targetId) ?? null : null), [active, targetId, games])
  const { texts, ready, failed, retry } = useGameTexts(target)
  return useMemo(() => {
    if (!target) return { games, loading: false, failed: false, retry }
    if (!ready) return { games: games.filter(g => g !== target), loading: true, failed, retry }
    return { games: games.map(g => (g === target ? { ...g, ...texts } : g)), loading: false, failed: false, retry }
  }, [games, target, texts, ready, failed, retry])
}
