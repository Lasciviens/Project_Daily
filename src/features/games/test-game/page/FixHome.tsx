import { useRef, type ReactNode } from 'react'
import { ChevronRight, Copy, ScanSearch, WandSparkles } from 'lucide-react'
import { TonePill, Truncate } from '../../../../shared/ui'
import { useTestGameStore } from '../testGameStore'
import type { TgSection } from '../tgPlaces'
import type { FixCounts } from '../tgFixCounts'
import { useScreenScroll } from './useScreenScroll'

function FixRow({ icon, title, count, what, onOpen }: { icon: ReactNode; title: string; count: number | null; what: string; onOpen: () => void }) {
  return (
    <div>
    <button type="button" onClick={onOpen} className="row row-interactive w-full py-2.5 text-left">
      <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-row bg-surface-2 text-fg-2 [&_svg]:h-5 [&_svg]:w-5">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <Truncate className="text-lead font-semibold text-fg">{title}</Truncate>
          {count != null && <TonePill tone={count > 0 ? 'warn' : 'success'}>{count.toLocaleString('en-GB')}</TonePill>}
        </span>
        <Truncate className="text-meta text-fg-muted">{what}</Truncate>
      </span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
    </button>
    </div>
  )
}

/** The Fix tab: what the library still needs, in three lists with what is left in each. */
export function FixHome({ counts }: { counts: FixCounts | null }) {
  const setSection = useTestGameStore(s => s.setSection)
  const run = useTestGameStore(s => s.scrapeRun)
  const open = (s: TgSection) => () => setSection(s)
  const root = useRef<HTMLElement>(null)
  useScreenScroll(root, 'fix')
  return (
    <section ref={root} aria-label="Fix" className="card max-w-[40rem] divide-y divide-line [&>div]:p-1.5">
      <FixRow icon={<WandSparkles />} title="Not scraped" count={counts?.unscraped ?? null} onOpen={open('unscraped')}
        what={run ? run.label : 'Find covers and facts on ScreenScraper'} />
      <FixRow icon={<Copy />} title="Duplicates" count={counts?.duplicates ?? null} onOpen={open('duplicates')} what="Merge the games you have twice" />
      <FixRow icon={<ScanSearch />} title="Needs review" count={counts?.review ?? null} onOpen={open('review')} what="No cover, genre, year or platform" />
    </section>
  )
}
