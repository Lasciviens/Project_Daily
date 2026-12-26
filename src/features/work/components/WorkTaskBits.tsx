import { Hourglass, ListChecks } from 'lucide-react'
import type { Task } from '../../todo/types'
import { Button, EmptyState, ToneDot, TonePill, Truncate, cx } from '../../../shared/ui'
import { PRIORITY_LABEL, PRIORITY_TONE } from '../../todo/taskTones'

// Small chips the Work views share beside a task row's own (todo/components/TaskRowParts), so the board, the list and
// the strip can never drift apart visually.

/** Its priority with the word: the dot of every task row. */
export function PriorityWord({ task }: { task: Task }) {
  return (
    <span data-tone={PRIORITY_TONE[task.priority]} title={`${PRIORITY_LABEL[task.priority]} priority`} className="tone-text inline-flex shrink-0 items-center gap-1.5 text-micro font-semibold leading-none">
      <ToneDot tone={PRIORITY_TONE[task.priority]} />{PRIORITY_LABEL[task.priority]}
    </span>
  )
}

export function WaitingChip({ text, className }: { text: string; className?: string }) {
  return (
    <TonePill tone="warn" className={cx('max-w-[10rem] shrink-0', className)}>
      <Hourglass aria-hidden className="h-3 w-3 shrink-0" />
      <Truncate>{text}</Truncate>
    </TonePill>
  )
}

/** The search and the priority left nothing, on the board and in the list. */
export function NoTasksMatch({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState bordered icon={<ListChecks />} title="No tasks match"
      action={<Button size="sm" tip="Clear the search and the priority filter" onClick={onClear}>Clear</Button>} className="max-w-xl" />
  )
}
