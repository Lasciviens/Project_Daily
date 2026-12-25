import { useMemo } from 'react'
import type { TgGame } from '../../testGameModel'
import { Button, Truncate, cx } from '../../../../../shared/ui'
import { Fold } from '../../../popup/Fold'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import { MISS_LABEL } from './tgScrapeQueueModel'

const ROWS_SHOWN = 50

/** The games of a run that need another way: those that failed and those ScreenScraper does not know, each with why. */
export function FixAllLists({ games, onOpenGame }: { games: TgGame[]; onOpenGame: (id: string) => void }) {
  const queue = useScrapeQueueStore(s => s.queue)
  const titles = useMemo(() => new Map(games.map(g => [g.id, g.title])), [games])
  if (!queue) return null
  const failed = queue.failed.map(f => ({ id: f.id, note: `${f.step === 'find' ? 'Lookup' : 'Save'}: ${f.reason}${f.unknown ? ' — not sent again by itself' : ''}` }))
  const misses = queue.misses.map(m => ({ id: m.id, note: m.why === 'unmatchable' && m.reason ? `${MISS_LABEL[m.why]}: ${m.reason}` : MISS_LABEL[m.why] }))
  return (
    <>
      {failed.length > 0 && <Fold card open id="scrape-failed" title={`Failed · ${failed.length}`}><Rows rows={failed} titles={titles} bad onOpenGame={onOpenGame} /></Fold>}
      {misses.length > 0 && <Fold card id="scrape-misses" title={`Not found · ${misses.length}`}><Rows rows={misses} titles={titles} onOpenGame={onOpenGame} /></Fold>}
    </>
  )
}

function Rows({ rows, titles, bad, onOpenGame }: { rows: { id: string; note: string }[]; titles: Map<string, string>; bad?: boolean; onOpenGame: (id: string) => void }) {
  return (
    <ul className="divide-y divide-line">
      {rows.slice(0, ROWS_SHOWN).map(r => (
        <li key={r.id} className="flex items-center gap-3 py-2">
          <div className="min-w-0 flex-1">
            <Truncate as="p" className="text-body font-medium text-fg">{titles.get(r.id) ?? 'A game no longer in the library'}</Truncate>
            <Truncate as="p" lines={2} className={cx('text-meta', bad ? 'text-danger' : 'text-fg-muted')}>{r.note}</Truncate>
          </div>
          {titles.has(r.id) && <Button size="sm" className="shrink-0" title={`Open ${titles.get(r.id)} — scrape it by hand`} onClick={() => onOpenGame(r.id)}>Open</Button>}
        </li>
      ))}
      {rows.length > ROWS_SHOWN && <li className="py-2 text-meta text-fg-muted">…and {rows.length - ROWS_SHOWN} more.</li>}
    </ul>
  )
}
