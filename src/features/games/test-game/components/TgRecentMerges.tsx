import { useMemo, useState } from 'react'
import { ChevronDown, Undo2 } from 'lucide-react'
import { Button, Truncate, cx } from '../../../../shared/ui'
import { formatDateTime } from '../../../../shared/utils/dateFormat'
import { useMergeJournal, useUndoGameMerges, type UndoTarget } from '../../hooks/useMergeGames'
import type { MergeJournalRow } from '../../api/gameMerge'
import type { TgGame } from '../testGameModel'

/** The journal's rows as the list shows them: one entry per "Merge all" run, one per single merge; newest first. */
function runsOf(rows: MergeJournalRow[]): { key: string; rows: MergeJournalRow[] }[] {
  const out: { key: string; rows: MergeJournalRow[] }[] = []
  const byRun = new Map<string, MergeJournalRow[]>()
  for (const r of rows) {
    const list = r.run_id ? byRun.get(r.run_id) : undefined
    if (list) { list.push(r); continue }
    const fresh = [r]
    if (r.run_id) byRun.set(r.run_id, fresh)
    out.push({ key: r.run_id ?? r.id, rows: fresh })
  }
  return out
}

function Merge({ row, kept, busy, onUndo }: { row: MergeJournalRow; kept: string; busy: boolean; onUndo: () => void }) {
  return (
    <li className="flex items-center gap-2 py-1 pl-3 pr-1">
      <span className="min-w-0 flex-1">
        <Truncate className="text-body font-medium text-fg">{row.removed_title}</Truncate>
        <Truncate className="text-meta text-fg-muted">{`into ${kept} · ${formatDateTime(row.created_at)}`}</Truncate>
      </span>
      <Button size="sm" variant="ghost" icon={<Undo2 />} className="shrink-0" disabled={busy} onClick={onUndo} tip={`Undo the merge of "${row.removed_title}"`}>Undo</Button>
    </li>
  )
}

/**
 * The merges that can still be undone (migration 246's journal, 30 days): each one with its own Undo, and a
 * "Merge all" run with one Undo for the whole run (owner, 24.12.2026: "Undone yes"). The database refuses an undo
 * that would overwrite something newer; the toast says why.
 */
export function TgRecentMerges({ games }: { games: TgGame[] }) {
  const journal = useMergeJournal()
  const undo = useUndoGameMerges()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const runs = useMemo(() => runsOf(journal.data ?? []), [journal.data])
  const titles = useMemo(() => new Map(games.map(g => [g.id, g.title])), [games])
  if (runs.length === 0) return null

  const kept = (r: MergeJournalRow) => titles.get(r.kept_id) ?? 'a game no longer in the library'
  // The journal is newest first, which is the order an undo of several has to run in.
  const targets = (rows: MergeJournalRow[]): UndoTarget[] => rows.map(r => ({ journalId: r.id, title: r.removed_title }))

  return (
    <section aria-label="Merged" className="flex flex-col gap-2">
      <h2 className="section-label px-1">Merged in the last 30 days</h2>
      <ul className="grid grid-cols-1 gap-2 @[48rem]/page:grid-cols-2 @[90rem]/page:grid-cols-3">
        {runs.map(run => (run.rows.length === 1
          ? (
            <li key={run.key} className="card">
              <ul><Merge row={run.rows[0]} kept={kept(run.rows[0])} busy={undo.isPending} onUndo={() => undo.mutate(targets(run.rows))} /></ul>
            </li>
          )
          : (
            <li key={run.key} className="card">
              <div className="flex items-center gap-1 py-1 pl-1 pr-1">
                <button
                  type="button" aria-expanded={!!open[run.key]} onClick={() => setOpen(o => ({ ...o, [run.key]: !o[run.key] }))}
                  title={open[run.key] ? 'Hide the merges of this run' : 'Show the merges of this run'}
                  className="row row-interactive min-w-0 flex-1 !gap-2 !px-2 text-left"
                >
                  <ChevronDown aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform', !open[run.key] && '-rotate-90')} />
                  <Truncate className="min-w-0 flex-1 text-body font-medium text-fg">{`${run.rows.length} merges · ${formatDateTime(run.rows[0].created_at)}`}</Truncate>
                </button>
                <Button size="sm" variant="ghost" icon={<Undo2 />} className="shrink-0" disabled={undo.isPending} onClick={() => undo.mutate(targets(run.rows))} tip={`Undo all ${run.rows.length} merges of this run`}>Undo all</Button>
              </div>
              {open[run.key] && (
                <ul className="border-t border-line">
                  {run.rows.map(r => <Merge key={r.id} row={r} kept={kept(r)} busy={undo.isPending} onUndo={() => undo.mutate(targets([r]))} />)}
                </ul>
              )}
            </li>
          )))}
      </ul>
    </section>
  )
}
