import { Suspense, useRef } from 'react'
import { Settings2 } from 'lucide-react'
import { IconButton, SkeletonTab } from '../../../../shared/ui'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { useBreakpoint } from '../../../../shared/hooks/useBreakpoint'
import { lazyWithReload } from '../../../../shared/utils/lazyWithReload'
import { useTestGameStore } from '../testGameStore'
import type { TgSection } from '../tgPlaces'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { useScrapeGames } from '../useScrapeGames'
import { GameTextWaiting } from '../../popup/GameText'
import { ChunkFailed } from './GamesStates'
import type { GameTool } from './GameTools'
import { ScreenBar } from './ScreenBar'
import { useScreenScroll } from '../../../../shared/list/useScreenScroll'

// Stats, Scrape, IGDB and the lists load on first visit: most sessions only browse the library, and together they are
// the bulk of the page's code.
const TgAnalyticsView = lazyWithReload('games-analytics', () => import('../components/TgAnalyticsView').then(m => m.TgAnalyticsView), ChunkFailed)
const TgScrapeView = lazyWithReload('games-scrape', () => import('../components/scrape/TgScrapeView').then(m => m.TgScrapeView), ChunkFailed)
const TgIgdbView = lazyWithReload('games-igdb', () => import('../components/igdb/TgIgdbView').then(m => m.TgIgdbView), ChunkFailed)
const GameTools = lazyWithReload('games-tools', () => import('./GameTools').then(m => m.GameTools), ChunkFailed)

/** The screens this file opens: every one but the Library, the Queue and Fix's own front page. */
export type GameScreenKey = Exclude<TgSection, 'library' | 'queue' | 'fix'>

const TITLE: Record<Exclude<GameScreenKey, 'stats'>, { title: string; intro: string }> = {
  unscraped: { title: 'Not scraped', intro: 'Find covers and facts on ScreenScraper' },
  duplicates: { title: 'Duplicates', intro: 'Games that share a title or a cover — maybe the same game twice' },
  review: { title: 'Needs review', intro: 'Games missing a cover, genres, a year or a platform' },
  scrape: { title: 'Scrape one game', intro: 'Find it on ScreenScraper and choose what to save' },
  igdb: { title: 'IGDB', intro: 'Game length, ratings and a link to each game on igdb.com' },
  steam: { title: 'Steam', intro: 'Your Steam library, achievements and store pages' },
  playstation: { title: 'PlayStation', intro: 'Your PlayStation library, play time and trophies' },
}
const FIX_LISTS: readonly TgSection[] = ['unscraped', 'duplicates', 'review']

/** The bar's way back: a ScreenScraper review to its results (or to the list it was opened from), a list to Fix, the rest to the Library. */
function useBack(section: TgSection, sideBySide: boolean) {
  const setSection = useTestGameStore(s => s.setSection)
  const fromBatch = useTestGameStore(s => s.scrapeFromBatch)
  const reviewing = useTestGameStore(s => s.scrapeReview != null)
  const setReview = useTestGameStore(s => s.setScrapeReview)
  const fromList = useTestGameStore(s => s.scrapeFromList)
  if (section === 'scrape' && fromBatch) return { label: 'Not scraped', tip: 'Not scraped — back to the list', go: () => window.history.back() }
  if (section === 'scrape' && reviewing && !sideBySide) return { label: 'Results', tip: 'Results — back to what was found', go: () => setReview(null) }
  if (section === 'scrape' && fromList) return { label: 'Not scraped', tip: 'Not scraped — back to the list', go: () => setSection('unscraped') }
  if (FIX_LISTS.includes(section)) return { label: 'Fix', tip: 'Fix — back to the three lists', go: () => setSection('fix') }
  return { label: 'Library', tip: 'Library — back to your games', go: () => setSection('library') }
}

/** A screen that is not a list of games: Stats, Fix's three lists and what ⋯ opens. Stats and IGDB keep the page's older look inside (`.tg-root`). */
export function GameScreen({ lib, phone, section }: {
  lib: TestGameLibrary; phone: boolean; section: GameScreenKey
}) {
  const root = useRef<HTMLDivElement>(null)
  const wide = useBreakpoint() === 'desktop'
  const openFields = useTestGameStore(s => s.setScrapeSettingsOpen)
  const scraping = section === 'scrape' || section === 'unscraped'
  const scrape = useScrapeGames(lib.games, scraping)
  const back = useBack(section, wide)
  // One game's place is that game's: another one starts at the top.
  const target = useTestGameStore(s => s.scrapeTargetId)
  useScreenScroll(root, section === 'scrape' ? `scrape:${target ?? ''}` : section, true)

  return (
    <div ref={root} className={section === 'stats' || section === 'igdb' ? 'tg-root' : undefined}>
      {section !== 'stats' && (
        <ScreenBar
          back={back} title={TITLE[section].title} intro={TITLE[section].intro}
          action={scraping ? <IconButton bordered size="sm" label="What to save from a scrape" onClick={() => openFields(true)}><Settings2 aria-hidden /></IconButton> : undefined}
        />
      )}
      {/* The picked game's own description could not be read: said here, the Scrape page stays as it is. */}
      {scraping && scrape.failed && <div className="pb-3"><GameTextWaiting failed onRetry={scrape.retry} what="the picked game's description" /></div>}
      <Suspense fallback={<SkeletonTab />}>
        {section === 'stats' ? <ErrorBoundary label="Stats" action="games_analytics"><TgAnalyticsView lib={lib} /></ErrorBoundary>
          : section === 'igdb' ? <ErrorBoundary label="IGDB" action="games_igdb"><TgIgdbView games={lib.games} counted={lib.countedGames} loading={lib.isLoading} /></ErrorBoundary>
          // One element for both Scrape screens: a lookup under way survives going from the list to one game and back.
          : scraping ? <ErrorBoundary label="ScreenScraper" action="games_scrape"><TgScrapeView games={scrape.games} counted={lib.countedGames} loading={lib.isLoading} layout={phone ? 'phone' : 'desktop'} /></ErrorBoundary>
          : <GameTools key={section} tool={section as GameTool} lib={lib} />}
      </Suspense>
    </div>
  )
}
