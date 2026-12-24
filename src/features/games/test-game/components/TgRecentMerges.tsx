import { useMemo, useState } from 'react'
import { ChevronDown, Undo2 } from 'lucide-react'
import { Truncate } from '../../../../shared/ui/Truncate'
import { formatDateTime } from '../../../../shared/utils/dateFormat'
import { useMergeJournal, useUndoGameMerges, type UndoTarget } from '../../hooks/useMergeGames'
import type { MergeJournalRow } from '../../api/gameMerge'
import type { TgGame } from '../testGameModel'

const UNDO_BTN = 'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-[var(--tg-accent)] disabled:opacity-50 [@media(hover:hover)]:hover:bg-[var(--tg-hover)] [@media(pointer:coarse)]:min-h-[44px]'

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
        <Truncate className="text-[14px] font-medium text-[var(--tg-text)]">{row.removed_title}</Truncate>
        <Truncate className="text-[12.5px] text-[var(--tg-muted)]">{`into ${kept} · ${formatDateTime(row.created_at)}`}</Truncate>
      </span>
      <button type="button" disabled={busy} onClick={onUndo} title={`Undo the merge of "${row.removed_title}"`} aria-label={`Undo the merge of "${row.removed_title}"`} className={UNDO_BTN}>
        <Undo2 aria-hidden className="h-4 w-4" /> Undo
      </button>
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
      <p className="text-[13.5px] leading-snug text-[var(--tg-text-2)]">Merged in the last 30 days. Undo brings the removed copy back.</p>
      <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2">
        {runs.map(run => (run.rows.length === 1
          ? (
            <li key={run.key} className="rounded-xl border border-[var(--tg-border)] bg-[var(--tg-panel)]">
              <ul><Merge row={run.rows[0]} kept={kept(run.rows[0])} busy={undo.isPending} onUndo={() => undo.mutate(targets(run.rows))} /></ul>
            </li>
          )
          : (
            <li key={run.key} className="rounded-xl border border-[var(--tg-border)] bg-[var(--tg-panel)]">
              <div className="flex items-center gap-1 py-1 pl-1 pr-1">
                <button
                  type="button" aria-expanded={!!open[run.key]} onClick={() => setOpen(o => ({ ...o, [run.key]: !o[run.key] }))}
                  title={open[run.key] ? 'Hide the merges of this run' : 'Show the merges of this run'}
                  className="flex min-h-[36px] min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left [@media(hover:hover)]:hover:bg-[var(--tg-hover)] [@media(pointer:coarse)]:min-h-[44px]"
                >
                  <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 tg-muted transition-transform ${open[run.key] ? 'rotate-180' : ''}`} />
                  <Truncate className="min-w-0 flex-1 text-[14px] font-medium text-[var(--tg-text)]">{`${run.rows.length} merges · ${formatDateTime(run.rows[0].created_at)}`}</Truncate>
                </button>
                <button
                  type="button" disabled={undo.isPending} onClick={() => undo.mutate(targets(run.rows))}
                  title={`Undo all ${run.rows.length} merges of this run`} aria-label={`Undo all ${run.rows.length} merges of this run`} className={UNDO_BTN}
                >
                  <Undo2 aria-hidden className="h-4 w-4" /> Undo all
                </button>
              </div>
              {open[run.key] && (
                <ul className="border-t border-[var(--tg-border)]">
                  {run.rows.map(r => <Merge key={r.id} row={r} kept={kept(r)} busy={undo.isPending} onUndo={() => undo.mutate(targets([r]))} />)}
                </ul>
              )}
            </li>
          )))}
      </ul>
    </section>
  )
}
