import { ListChecks, RotateCcw } from 'lucide-react'
import type { TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { Button } from '../../../../../shared/ui'
import { TgScrapeCard } from './TgScrapeParts'
import { ReplaceNote } from './ReplaceNote'
import { WhichGames } from './WhichGames'
import { useFixAll } from './useFixAll'

/**
 * "Fix all" before it runs (owner, 23.12.2026: "just quick button and fix them all by queue"): which games, one button,
 * and what it leaves out. A match by the game's exact file is saved with "What to save"; everything else waits for a
 * tap. While a run is there, FixAllRun stands in its place.
 */
export function FixAllStart({ games, loading }: { games: TgGame[]; loading: boolean }) {
  const choice = useTestGameStore(s => s.scrapeBatch)
  const { queue, scope, line, ready, start, retry, unread, readAgain, reading } = useFixAll(games, loading, choice)
  if (queue) return null
  const n = scope.ids.length, out = scope.skipped.length
  return (
    <TgScrapeCard title="Fix all" className="@container">
      <div className="flex flex-col gap-3 @[40rem]:flex-row @[40rem]:items-center">
        <div className="min-w-0 flex-1"><WhichGames games={games} /></div>
        <Button
          variant="primary" icon={<ListChecks />} disabled={!ready || !n} onClick={start} className="shrink-0 @[40rem]:min-w-[12rem]"
          tip={n ? `Fix all — ${line}, 10 at a time: a match by the game’s own file is saved, a name match waits for your tap` : 'Fix all — nothing to look up in this list'}
        >
          Fix all{n ? ` · ${n.toLocaleString('en-GB')}` : ''}
        </Button>
      </div>
      <p className="mt-2.5 text-meta text-fg-muted">
        {loading ? 'Loading…' : n ? <>{line}. A match by the game’s own file is saved; the rest waits for your pick. <ReplaceNote /></> : 'Nothing to look up in this list.'}
      </p>
      {unread && (
        <div className="mt-1 flex items-center justify-between gap-3">
          <p role="status" className="min-w-0 text-meta text-fg-2">Which games were not found last time could not be read, so Fix all waits.</p>
          <Button size="sm" variant="ghost" icon={<RotateCcw />} className="shrink-0" loading={reading} onClick={readAgain}>Try again</Button>
        </div>
      )}
      {out > 0 && !unread && (
        <div className="mt-1 flex items-center justify-between gap-3">
          <p className="min-w-0 text-meta text-fg-muted">{out} game{out === 1 ? '' : 's'} left out: not found last time, or you answered “None of these”.</p>
          <Button size="sm" variant="ghost" icon={<RotateCcw />} className="shrink-0" disabled={!ready} onClick={retry} tip={`Retry — run Fix all on the ${out} game${out === 1 ? '' : 's'} left out`}>Retry · {out}</Button>
        </div>
      )}
    </TgScrapeCard>
  )
}
