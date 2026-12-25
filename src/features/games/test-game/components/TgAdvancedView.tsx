import { useMemo, type ReactNode } from 'react'
import { Copy, Gamepad2, Monitor, ScanSearch, type LucideIcon } from 'lucide-react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { NeedsReviewTab } from '../../components/NeedsReviewTab'
import { SteamTab } from '../../components/SteamTab'
import { PlayStationTab } from '../../components/PlayStationTab'
import { useTestGameStore, type AdvancedTab } from '../testGameStore'
import { needsReviewList, type TgGame } from '../testGameModel'
import { TgErrorState } from './TgStates'
import { TgDuplicatesTab } from './TgDuplicatesTab'
import { Truncate } from '../../../../shared/ui/Truncate'

// The previous Games page's tools the new design has no place for yet,
// mounted verbatim — same components, same hooks, same data. The header
// renders the tab pills; this renders the active tab inside the page's own
// chrome. The legacy component sits in `.tg-legacy`, which remaps the app's
// cream/ink/accent tokens onto this page's palette (testGame.css), so it
// reads as part of the page in both themes without being rewritten.

const TABS: Record<AdvancedTab, { title: string; intro: string; Icon: LucideIcon }> = {
  review: {
    title: 'Needs review', Icon: ScanSearch,
    intro: 'Games missing a cover, genres, a year or a platform.',
  },
  duplicates: {
    title: 'Duplicates', Icon: Copy,
    intro: 'Games that share a title or a cover — maybe the same game twice.',
  },
  steam: {
    title: 'Steam', Icon: Monitor,
    intro: 'Your Steam library, achievements and store pages.',
  },
  playstation: {
    title: 'PlayStation', Icon: Gamepad2,
    intro: 'Your PlayStation library, playtime and trophies.',
  },
}

/**
 * Scrape → Many games on "No cover" — where Data health's Cover art row lands too
 * (tgAnalyticsNav.openScrapeBatch). Written out here: that module is Analytics' lazy
 * code, and importing it from this page too would split it into a file of its own,
 * one more name in the list every page downloads first.
 */
function openNoCoverBatch() {
  const s = useTestGameStore.getState()
  s.updateScrapeBatch({ filter: 'no_cover', system: '' })
  s.setSection('scrape')
  s.setScrapeMode('batch')
}

export function TgAdvancedView({ onOpenDetail, games = [], loading = false, error = null, onRetry }: {
  onOpenDetail: (id: string) => void
  /** The page's rows — Needs review is computed from them, not re-fetched. */
  games?: TgGame[]
  /** The library is still loading or failed: Needs review must not read "nothing needs attention" then. */
  loading?: boolean
  error?: unknown
  onRetry?: () => void
}) {
  const tab = useTestGameStore(s => s.advancedTab)
  // A persisted tab from an older build may no longer exist.
  const active: AdvancedTab = tab in TABS ? tab : 'review'
  const { title, intro, Icon } = TABS[active]
  const reviewItems = useMemo(() => needsReviewList(games), [games])
  // The one reason here ScreenScraper can fix for many games at once. A row's
  // `cover` is its first cover candidate — none is Many games' "No cover" rule,
  // so the hand-off lands on those games.
  const coverless = reviewItems.some(x => x.cover === null)

  let content: ReactNode
  switch (active) {
    // Both render reverse-engineered or third-party payloads; a
    // render-time throw stays inside this card instead of blanking the page.
    case 'steam':
      content = <ErrorBoundary label="Steam" action="test_game_steam_tab"><SteamTab /></ErrorBoundary>
      break
    case 'playstation':
      content = <ErrorBoundary label="PlayStation" action="test_game_psn_tab"><PlayStationTab /></ErrorBoundary>
      break
    case 'duplicates':
      content = error != null && onRetry
        ? <TgErrorState error={error} onRetry={onRetry} />
        : loading
          ? <p role="status" className="py-12 text-center text-[13px] tg-muted">Loading your library…</p>
          : <TgDuplicatesTab games={games} onOpenDetail={onOpenDetail} />
      break
    default:
      content = error != null && onRetry
        ? <TgErrorState error={error} onRetry={onRetry} />
        : loading
          ? <p role="status" className="py-12 text-center text-[13px] tg-muted">Loading your library…</p>
          : (
            <NeedsReviewTab
              onOpenDetail={onOpenDetail} items={reviewItems}
              action={coverless ? (
                <button
                  type="button" onClick={openNoCoverBatch}
                  title="Fix covers — open Scrape → Many games on the games without a cover; Fix all looks them up there"
                  className="ml-auto inline-flex min-h-[44px] shrink-0 items-center px-2 text-xs font-semibold text-accent-600 hover:underline"
                >
                  Fix covers
                </button>
              ) : undefined}
            />
          )
  }

  return (
    // Keyed by tab: each feature mounts fresh, and a boundary that caught an
    // error in one tab never carries that error into the next.
    <section key={active} aria-labelledby="tg-adv-title" className="tg-panel tg-adv overflow-hidden">
      <header className="flex items-center gap-3 border-b border-[var(--tg-border)] px-4 py-3.5 sm:px-5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--tg-accent-soft)] text-[var(--tg-accent)]">
          <Icon size={20} strokeWidth={2} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="tg-adv-title" className="min-w-0 text-[15px] font-semibold text-[var(--tg-text)]"><Truncate>{title}</Truncate></h2>
          <p className="text-[12.5px] leading-snug tg-muted">{intro}</p>
        </div>
      </header>
      <div className="tg-legacy p-3 sm:p-5">{content}</div>
    </section>
  )
}
