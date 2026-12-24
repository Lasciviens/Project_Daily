import { useMemo, type ReactNode } from 'react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { NeedsReviewTab } from '../../components/NeedsReviewTab'
import { SteamTab } from '../../components/SteamTab'
import { PlayStationTab } from '../../components/PlayStationTab'
import { useTestGameStore } from '../testGameStore'
import { needsReviewList } from '../testGameModel'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { TgDuplicatesTab } from '../components/TgDuplicatesTab'
import { LibraryFailed } from './GamesStates'

export type GameTool = 'review' | 'duplicates' | 'steam' | 'playstation'

/**
 * Not scraped on "No cover" — where Data health's Cover art row lands too (tgAnalyticsNav.openScrapeBatch). Written out
 * here: that module is Stats' lazy code, and importing it from this one too would split it into a file of its own, one
 * more name in the list every page downloads first.
 */
function openNoCover() {
  const s = useTestGameStore.getState()
  s.updateScrapeBatch({ filter: 'no_cover', system: '' })
  s.setSection('unscraped')
}

/** Fix → Needs review: from the rows the page holds, never fetched again. */
function Review({ lib, onOpenDetail }: { lib: TestGameLibrary; onOpenDetail: (id: string) => void }) {
  const items = useMemo(() => needsReviewList(lib.countedGames), [lib.countedGames])
  // The one reason here ScreenScraper can fix for many games at once. A row's `cover` is its first cover candidate —
  // none is Not scraped's "No cover" rule, so the hand-off lands on those games.
  const coverless = items.some(x => x.cover === null)
  return (
    <NeedsReviewTab
      onOpenDetail={onOpenDetail} items={items}
      action={coverless ? (
        <button
          type="button" onClick={openNoCover}
          title="Fix covers — open Not scraped on the games without a cover; Fix all looks them up there"
          className="ml-auto inline-flex min-h-[44px] shrink-0 items-center px-2 text-meta font-semibold text-accent-600 hover:underline"
        >
          Fix covers
        </button>
      ) : undefined}
    />
  )
}

/** Two of Fix's lists and More's two libraries, each in one card. */
export function GameTools({ tool, lib, onOpenDetail }: { tool: GameTool; lib: TestGameLibrary; onOpenDetail: (id: string) => void }) {
  let content: ReactNode
  // Both render reverse-engineered or third-party payloads; a render-time throw stays inside this card.
  if (tool === 'steam') content = <ErrorBoundary label="Steam" action="test_game_steam_tab"><SteamTab /></ErrorBoundary>
  else if (tool === 'playstation') content = <ErrorBoundary label="PlayStation" action="test_game_psn_tab"><PlayStationTab /></ErrorBoundary>
  else if (lib.isError) content = <LibraryFailed lib={lib} />
  else if (lib.isLoading) content = <p role="status" className="py-12 text-center text-body text-fg-muted">Loading your library…</p>
  else content = tool === 'duplicates' ? <TgDuplicatesTab games={lib.countedGames} onOpenDetail={onOpenDetail} /> : <Review lib={lib} onOpenDetail={onOpenDetail} />
  return <section className="card p-3 sm:p-5">{content}</section>
}
