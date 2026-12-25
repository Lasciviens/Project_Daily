import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useScrollEdges } from '../../../../shared/hooks/useScrollEdges'
import { PagedStrip } from '../../../../shared/ui/ScrollPager'
import { useTestGameStore } from '../testGameStore'
import { TG_SECTION_ENTRIES, sectionCount, type TgNavCounts } from './tgSections'

// Fades whichever edge has more pills beyond it. At 393px the row can end
// exactly between two pills, and iOS shows no scrollbar until you scroll, so
// without it the page read as having only the first three sections.
const FADE_RIGHT = '[mask-image:linear-gradient(to_right,#000_calc(100%-36px),transparent)] [-webkit-mask-image:linear-gradient(to_right,#000_calc(100%-36px),transparent)]'
const FADE_LEFT = '[mask-image:linear-gradient(to_right,transparent,#000_28px)] [-webkit-mask-image:linear-gradient(to_right,transparent,#000_28px)]'
const FADE_BOTH = '[mask-image:linear-gradient(to_right,transparent,#000_28px,#000_calc(100%-36px),transparent)] [-webkit-mask-image:linear-gradient(to_right,transparent,#000_28px,#000_calc(100%-36px),transparent)]'

/**
 * The phone's section row under the app header: every section as a pill
 * (scrolling sideways, an edge faded while more pills sit beyond it), with
 * page-wide actions pinned at its end — search, random and the library's ⋯
 * menu (and, on a phone held sideways, the scope and list tools too). It
 * replaces the page's old bottom tab bar and More sheet: the app's own tab bar
 * is the phone's chrome now.
 */
export function TgMobileSections({ counts, actions }: { counts: TgNavCounts; actions?: ReactNode }) {
  const section = useTestGameStore(s => s.section)
  const setSection = useTestGameStore(s => s.setSection)
  const scrapeRun = useTestGameStore(s => s.scrapeRun)
  const openScrapeRun = useTestGameStore(s => s.openScrapeRun)
  const navRef = useRef<HTMLElement>(null)
  const edges = useScrollEdges(navRef)
  // Keeps the active pill on screen when it sits past the row's edge — again
  // once the counts arrive, since they widen the pills before it.
  const activeRef = useRef<HTMLButtonElement>(null)
  const countsKey = `${counts.queue}|${counts.wishlist}|${counts.completed}|${counts.review}|${scrapeRun ? 1 : 0}`
  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [section, countsKey])
  const fade = edges.left && edges.right ? FADE_BOTH : edges.right ? FADE_RIGHT : edges.left ? FADE_LEFT : ''

  return (
    <div className="flex items-center gap-1 pr-[max(0.5rem,env(safe-area-inset-right))] pt-1.5">
      <PagedStrip
        look="games"
        noun="sections"
        as="nav"
        trackRef={navRef}
        aria-label="Game Library sections"
        wrapClassName="flex-1"
        className={`flex gap-1.5 py-1 pl-[max(1rem,env(safe-area-inset-left))] pr-2 scroll-pl-[max(1rem,env(safe-area-inset-left))] scroll-pr-8 ${fade}`}
      >
        {TG_SECTION_ENTRIES.map(e => {
          const active = section === e.key
          const count = sectionCount(e, counts)
          // A Fix all run shows on Scrape wherever the owner is on the page; its pill then opens the run's card.
          const run = e.key === 'scrape' ? scrapeRun : null
          return (
            <button
              key={e.key}
              ref={active ? activeRef : undefined}
              type="button"
              aria-current={active ? 'page' : undefined}
              // setSection resets the status filter and platform scope, so
              // re-tapping the current pill must not clear what a sheet just set.
              onClick={() => { if (run) openScrapeRun(); else if (!active) setSection(e.key) }}
              aria-label={run ? `${e.short} · ${run.label}` : undefined}
              title={run ? run.label : undefined}
              className={`tg-tab shrink-0 !gap-1.5 !px-3.5 ${active ? 'is-active' : 'bg-[var(--tg-panel)] ring-1 ring-inset ring-[var(--tg-border)]'}`}
            >
              {e.short}
              {count != null && (
                <span className="tg-tab-count inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-full bg-[color-mix(in_srgb,currentColor_12%,transparent)] px-1.5">
                  {count > 999 ? '999+' : count}
                </span>
              )}
              {run && (
                <span aria-hidden className="tg-tab-count inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-full bg-[color-mix(in_srgb,currentColor_12%,transparent)] px-1.5">
                  {run.text}
                </span>
              )}
            </button>
          )
        })}
      </PagedStrip>
      {actions}
    </div>
  )
}
