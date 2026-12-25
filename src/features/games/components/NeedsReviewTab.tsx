import type { ReactNode } from 'react'
import { InfoBubble } from '../../../shared/components/InfoBubble'
import { CoverImg, SystemChip } from './gameCardKit'
import type { Game } from '../types'
import { Truncate } from '../../../shared/ui/Truncate'

// Replaces RP5's 18-rule, 5-view audit-scoring system with the much smaller
// thing this app actually needs day to day: a plain list of games missing
// something real (a cover, any genre, a release year, a platform, a primary
// variant) or explicitly flagged needs_review — the reasons come from
// testGameModel.needsReviewReasons. See migration
// 089's header note for why the full audit view wasn't ported — it was
// one-time cataloguing QA, not an ongoing personal-use feature.
export interface ReviewItem { game: Game; reasons: string[]; cover: string | null }

/**
 * The list the Games page computed from rows it already holds
 * (testGameModel.needsReviewList) — no fetch here, so no failure mode of its own.
 */
export function NeedsReviewTab({ onOpenDetail, items, action }: {
  onOpenDetail: (id: string) => void
  items: ReviewItem[]
  /** A button for the whole list, at the end of the count line (the Games page's "Fix covers"). */
  action?: ReactNode
}) {
  const list = items
  const games = list.map(x => x.game)

  if (games.length === 0) return (
    <div className="text-center py-16 text-ink-400">
      <p className="text-3xl mb-3">✅</p>
      <p className="text-sm font-medium text-ink-700">Nothing needs attention</p>
      <p className="text-xs mt-1">Every game has a cover, genres, a release year and a primary platform.</p>
    </div>
  )

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <p className="text-xs text-ink-400">{games.length} game{games.length !== 1 ? 's' : ''} could use a closer look.</p>
        <InfoBubble label="What does this check?">
          A game shows up here if it's missing a cover, genres, a release year, a platform, or a chosen primary platform — or if a future sync explicitly flagged it as an uncertain match. Nothing here is auto-fixed; it's just a pointer to what's incomplete.
        </InfoBubble>
        {action}
      </div>
      {/* Each row's open-detail button and its scrape button are SIBLINGS
          inside the <li>, never nested: a <button> inside a <button> is
          invalid HTML and the parser silently hoists the inner one out — the
          same trap FoodTile's corner buttons already documented. */}
      <ul className="flex flex-col gap-2">
        {list.map(({ game: g, reasons, cover }) => (
          <li key={g.id}
            className="flex items-center gap-2 p-3 bg-cream-50 rounded-xl border border-orange-200 hover:border-orange-400 transition-colors">
            <button onClick={() => onOpenDetail(g.id)}
              className="flex-1 min-w-0 flex items-center gap-3 text-left">
              <div className="flex-shrink-0 w-10 rounded-lg overflow-hidden border border-ink-100 bg-ink-100" style={{ aspectRatio: '3/4' }}>
                <CoverImg url={cover} title={g.title} />
              </div>
              <div className="flex-1 min-w-0">
                <Truncate as="p" className="text-sm font-semibold text-ink-800">{g.title}</Truncate>
                <div className="flex flex-wrap items-center gap-1 mt-1">
                  <SystemChip game={g} size="sm" />
                  {reasons.map(r => (
                    <span key={r} className="text-[10px] font-medium bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full">{r}</span>
                  ))}
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
