import { useMemo } from 'react'
import { CircleCheck, WandSparkles } from 'lucide-react'
import { InfoBubble } from '../../../../shared/components/InfoBubble'
import { Button, EmptyState, TonePill, Truncate } from '../../../../shared/ui'
import { openGame } from '../../openGame'
import { GameThumb } from '../components/GameThumb'
import { needsReviewList, platformInfo } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { rememberDepth } from '../../../../shared/list/listDepth'
import { num } from '../../../../shared/utils/number'

/**
 * Not scraped on "No cover" — where Data health's Cover art row lands too (tgAnalyticsNav.openScrapeBatch). Written out
 * here: that module is Stats' lazy code, and importing it from this one too would split it into a file of its own, one
 * more name in the list every page downloads first.
 */
function openNoCover() {
  const s = useTestGameStore.getState()
  s.updateScrapeBatch({ filter: 'no_cover', system: '' })
  rememberDepth('games', 'unscraped', 0)
  s.setSection('unscraped')
}

/**
 * Fix → Needs review: the games missing something real (a cover, any genre, a release year, a platform) or flagged by a
 * sync, each with why (testGameModel.needsReviewReasons) — from the rows the page holds, never fetched again.
 */
export function ReviewList({ lib }: { lib: TestGameLibrary }) {
  const items = useMemo(() => needsReviewList(lib.countedGames), [lib.countedGames])
  if (items.length === 0) {
    return <EmptyState className="card" icon={<CircleCheck />} title="Nothing needs attention" description="Every game has a cover, genres, a release year and a primary platform." />
  }
  // The one reason here ScreenScraper can fix for many games at once. A row's `cover` is its first cover candidate —
  // none is Not scraped's "No cover" rule, so the hand-off lands on those games.
  const coverless = items.some(x => x.cover === null)
  return (
    <section aria-label="Needs review" className="card">
      <div className="flex min-h-[44px] items-center gap-1.5 border-b border-line py-1 pl-3 pr-1.5 sm:pl-4">
        <p className="text-meta text-fg-muted">{num(items.length)} game{items.length !== 1 ? 's' : ''} could use a closer look</p>
        <span className="flex shrink-0 items-center"><InfoBubble label="What does this check?">
          A game shows up here if it's missing a cover, genres, a release year, a platform, or a chosen primary platform — or if a sync flagged it as an uncertain match. Nothing here is auto-fixed; it's just a pointer to what's incomplete.
        </InfoBubble></span>
        {coverless && <Button size="sm" variant="ghost" icon={<WandSparkles />} className="ml-auto shrink-0" title="Fix covers — open Not scraped on the games without a cover; Fix all looks them up there" onClick={openNoCover}>Fix covers</Button>}
      </div>
      <ul className="grid grid-cols-1 gap-x-4 p-1.5 @[48rem]/page:grid-cols-2 @[90rem]/page:grid-cols-3">
        {items.map(({ game: g, reasons }) => (
          <li key={g.id} className="[contain-intrinsic-size:auto_80px] [content-visibility:auto]">
            <button type="button" onClick={() => openGame(g.id, () => items.map(x => x.game.id))} className="row row-interactive w-full py-1.5 text-left">
              <GameThumb game={g} className="h-16 w-12" />
              <span className="min-w-0 flex-1">
                <Truncate className="text-body font-semibold text-fg">{g.title}</Truncate>
                <Truncate className="text-meta text-fg-muted">{platformInfo(g.platformKey).name}</Truncate>
                <span className="mt-1 flex flex-wrap gap-1">{reasons.map(r => <TonePill key={r} tone="warn">{r}</TonePill>)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
