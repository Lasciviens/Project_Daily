import type { ReactNode } from 'react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { SkeletonTab } from '../../../../shared/ui'
import { SteamTab } from '../../components/SteamTab'
import { PlayStationTab } from '../../components/PlayStationTab'
import { openGame } from '../../openGame'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { TgDuplicatesTab } from '../components/TgDuplicatesTab'
import { LibraryFailed } from './GamesStates'
import { ReviewList } from './ReviewList'

export type GameTool = 'review' | 'duplicates' | 'steam' | 'playstation'

/** Two of Fix's lists, each made of its own cards, and More's two libraries, each in one card. */
export function GameTools({ tool, lib }: { tool: GameTool; lib: TestGameLibrary }) {
  if (tool === 'steam' || tool === 'playstation') {
    // Both render reverse-engineered or third-party payloads; a render-time throw stays inside this card.
    const content: ReactNode = tool === 'steam'
      ? <ErrorBoundary label="Steam" action="test_game_steam_tab"><SteamTab /></ErrorBoundary>
      : <ErrorBoundary label="PlayStation" action="test_game_psn_tab"><PlayStationTab /></ErrorBoundary>
    return <section className="card p-4 sm:p-5">{content}</section>
  }
  if (lib.isError) return <section className="card"><LibraryFailed lib={lib} /></section>
  if (lib.isLoading) return <SkeletonTab />
  return tool === 'duplicates' ? <TgDuplicatesTab games={lib.countedGames} onOpenDetail={openGame} /> : <ReviewList lib={lib} />
}
