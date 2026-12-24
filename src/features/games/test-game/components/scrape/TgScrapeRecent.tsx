import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { useRecentRuns, useUndoScrape } from '../../../scraper/useScrape'
import type { RecentRun } from '../../../scraper/ssApi'
import { Fold } from '../../../popup/Fold'
import { ConfirmDialog } from '../../../../../shared/components/ConfirmDialog'
import { Button, Truncate } from '../../../../../shared/ui'
import { formatDateTime } from '../../../../../shared/utils/dateFormat'

/**
 * The last saves, one per run, each with Undo — read from the journal, so an
 * undo never depends on still being on the screen that made the save.
 */
export function TgScrapeRecent() {
  const [confirm, setConfirm] = useState<RecentRun | null>(null)
  const runs = useRecentRuns(true)
  const undo = useUndoScrape()
  const list = runs.data ?? []
  if (!list.length) return null
  const live = list.filter(r => r.undoable > 0)
  return (
    <>
      <Fold card id="scrape-recent" title={`Recent saves · ${live.length}`}>
        <ul className="divide-y divide-line">
          {list.map(r => (
            <li key={r.run_id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <Truncate as="p" className="text-body font-medium text-fg">
                  {r.games.length === 1 ? (r.games[0].title ?? 'One game') : `${r.games.length} games`}
                </Truncate>
                <p className="text-meta text-fg-muted">
                  {formatDateTime(r.created_at)}
                  {r.undone ? ' · undone' : r.undoable === 0 ? ' · a newer scrape replaced it' : r.undoable < r.games.length ? ` · ${r.undoable} can still be undone` : ''}
                </p>
              </div>
              {r.undoable > 0 && <Button size="sm" className="shrink-0" icon={<Undo2 />} disabled={undo.isPending} onClick={() => setConfirm(r)}>Undo</Button>}
            </li>
          ))}
        </ul>
      </Fold>
      <ConfirmDialog
        open={!!confirm} destructive={false}
        title={confirm && confirm.games.length > 1 ? `Undo this save of ${confirm.games.length} games?` : 'Undo this save?'}
        message="Fields go back to what they were before the save (anything you changed since is kept) and its copies are deleted."
        confirmLabel="Undo"
        onConfirm={() => { if (confirm) undo.mutate({ runId: confirm.run_id, gameIds: confirm.games.map(g => g.game_id), scope: 'run' }) }}
        onClose={() => setConfirm(null)}
      />
    </>
  )
}
