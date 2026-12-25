import { ConfirmDialog } from '../../../../shared/components/ConfirmDialog'
import { Button } from '../../../../shared/ui'
import { OWN_LOSS_KINDS } from '../tgSureDuplicates'
import type { SureMerge, SurePress } from '../useSureMerge'

const NAMED = 3
/** Which merges lose something of the owner's own, by name: the question is asked where the list is not on screen too. */
function droppingLine(titles: readonly string[], of: number): string | null {
  const n = titles.length
  if (!n) return null
  if (of === 1) return `This drops ${OWN_LOSS_KINDS} of the removed copy.`
  const named = titles.slice(0, NAMED).join(', ')
  return `${n} of them drop${n === 1 ? 's' : ''} ${OWN_LOSS_KINDS} of the removed copy: ${named}${n > NAMED ? ` and ${n - NAMED} more (all marked in the Duplicates list)` : ''}.`
}

/** The one question before "Merge all", or a row's own Merge, writes anything: how many, what is dropped, and that Undo brings it back. */
export function MergeAllQuestion({ merge, open, onClose, game }: { merge: SurePress; open: boolean; onClose: () => void; /** A row's own Merge: its title. */ game?: string }) {
  const n = merge.pairs.length
  return (
    <ConfirmDialog
      open={open} destructive={false}
      title={game ? `Merge "${game}"?` : `Merge ${n} duplicate${n === 1 ? '' : 's'}?`}
      message={[
        `${n === 1 ? '1 copy is' : `${n} copies are`} merged into the copy marked Kept and removed.`,
        droppingLine(merge.dropping, n),
        `Undo brings ${n === 1 ? 'it' : 'each one'} back: for 30 days, while the kept game stays as the merge left it.`,
      ].filter(Boolean).join('\n')}
      confirmLabel={game ? 'Merge' : 'Merge all'}
      onClose={onClose} onConfirm={merge.start}
    />
  )
}

/** The copies that could not be read, a run on its way, and what the last one did. */
export function MergeAllState({ merge, failedOnly = false }: { merge: SureMerge; failedOnly?: boolean }) {
  const { copies, busy, progress, done } = merge
  return (
    <>
      {copies.isError && (
        <p role="alert" className="flex flex-wrap items-center gap-x-2 text-body text-fg">
          The copies could not be read, so nothing can be merged yet. <Button size="sm" onClick={() => void copies.refetch()}>Try again</Button>
        </p>
      )}
      {busy && progress && (
        <div role="status" className="flex flex-col gap-1.5 text-body text-fg">
          <span>{`Merging ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`}</span>
          <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-surface-2">
            <span className="block h-full rounded-full bg-accent-500 transition-[width] motion-reduce:transition-none" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} />
          </span>
        </div>
      )}
      {done && !(failedOnly && done.ok) && <p role="status" data-tone={done.ok ? 'success' : 'warn'} className="tone-soft rounded-row px-3 py-2 text-body text-fg">{done.text}</p>}
    </>
  )
}
