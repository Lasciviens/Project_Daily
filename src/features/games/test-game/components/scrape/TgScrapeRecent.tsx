import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { useRecentRuns, useUndoScrapeRun } from '../../../scraper/useScrape'
import type { RecentRun } from '../../../scraper/ssApi'
import { Fold } from '../../../popup/Fold'
import { ConfirmDialog } from '../../../../../shared/components/ConfirmDialog'
import { Button, Truncate } from '../../../../../shared/ui'
import { formatDateTime } from '../../../../../shared/utils/dateFormat'
import { UNDO_CHUNK } from './tgScrapeQueueModel'

/** The last saves with their Undo, on Not scraped and on Scrape one; read when it is opened. */
export function TgScrapeRecent() {
  return <Fold card id="scrape-recent" title="Recent saves" hint="Undo what was saved"><Runs /></Fold>
}

/**
 * One line per run — read from the journal, so an undo never depends on still
 * being on the screen that made the save.
 */
function Runs() {
  const [confirm, setConfirm] = useState<RecentRun | null>(null)
  const runs = useRecentRuns(true)
  const undo = useUndoScrapeRun()
  if (runs.isError) return <p role="alert" className="flex flex-wrap items-center gap-2 py-2 text-body text-fg">The last saves could not be read. <Button size="sm" onClick={() => void runs.refetch()}>Try again</Button></p>
  if (!runs.data) return <p role="status" className="py-2 text-body text-fg-muted">Reading the last saves…</p>
  if (!runs.data.length) return <p className="py-2 text-body text-fg-muted">Nothing was saved from a scrape yet.</p>
  return (
    <>
      <ul className="divide-y divide-line">
        {runs.data.map(r => (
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
      <ConfirmDialog
        open={!!confirm} destructive={false}
        title={confirm && confirm.games.length > 1 ? `Undo this save of ${confirm.games.length} games?` : 'Undo this save?'}
        message="Fields go back to what they were before the save (anything you changed since is kept) and its copies are deleted."
        confirmLabel="Undo"
        onConfirm={() => { if (confirm) undo.mutate({ runId: confirm.run_id, gameIds: confirm.games.map(g => g.game_id), chunk: UNDO_CHUNK }) }}
        onClose={() => setConfirm(null)}
      />
    </>
  )
}
