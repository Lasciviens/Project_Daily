import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { Task, TaskStatus } from '../../todo/types'
import { FoldArrow, Rolling, RowList } from '../../../shared/ui'
import type { TaskActions } from '../../todo/hooks/useTaskActions'
import WorkTaskCard from './WorkTaskCard'
import { OVERDUE_TONE } from './workMeta'

interface Props {
  /** The cards, one ticked a moment ago still among them (WorkPage's `placed`). */
  tasks: Task[]
  /** How many are overdue now. */
  count: number
  /** What the page's lists show (RowList). */
  scope: string
  focusedTaskIds: string[]
  act: TaskActions
  onStatusChange: (id: string, status: TaskStatus) => void
}

// Overdue is a property, not a board column: these tasks surface here above
// the board (in-progress ones stay on the board — see WorkBoard). The strip
// is sized to its cards, never a full-width band round a single card.
export default function OverdueStrip({ tasks, count, scope, focusedTaskIds, act, onStatusChange }: Props) {
  const [open, setOpen] = useState(true)

  return (
    <section data-tone={OVERDUE_TONE} className="max-w-full rounded-card border border-danger/30 bg-danger-soft/50 sm:w-fit sm:min-w-[22rem]">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="tone-text flex min-h-[44px] w-full items-center gap-2 px-4 py-2 text-left"
      >
        <AlertTriangle aria-hidden className="h-4 w-4" />
        <span className="text-micro font-semibold uppercase tracking-[0.09em]">Overdue</span>
        <span className="count-badge"><Rolling>{count}</Rolling></span>
        <FoldArrow open={open} className="ml-auto" />
      </button>
      {open && (
        <RowList scope={scope} className="flex flex-col gap-2 px-2 pb-2 sm:flex-row sm:flex-wrap sm:items-start">
          {tasks.map(task => (
            <div key={task.id} className="sm:w-[21rem]">
            <WorkTaskCard
              task={task}
              accentTone={OVERDUE_TONE}
              act={act}
              onStatusChange={onStatusChange}
              isFocused={focusedTaskIds.includes(task.id)}
            />
            </div>
          ))}
        </RowList>
      )}
    </section>
  )
}
