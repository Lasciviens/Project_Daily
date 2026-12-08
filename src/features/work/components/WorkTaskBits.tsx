import { Hourglass } from 'lucide-react'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { formatDate } from '../../../shared/utils/dateFormat'
import type { Task } from '../../todo/types'
import { TonePill, Truncate, cx } from '../../../shared/ui'
import { PRIORITY_ICON, PRIORITY_LABEL, PRIORITY_TONE, dueLabel } from './workMeta'
import { dueTone } from '../../todo/taskTones'
import { todayStr, tomorrowStr } from '../../../shared/utils/dateUtils'

// Small chips every Work view shares (card, list row, focus strip), so the
// board, the list and the strip can never drift apart visually.

export function PriorityMark({ task, withLabel = false }: { task: Task; withLabel?: boolean }) {
  return (
    <span
      data-tone={PRIORITY_TONE[task.priority]}
      title={`${PRIORITY_LABEL[task.priority]} priority`}
      className="tone-text inline-flex shrink-0 items-center gap-1 text-micro leading-none"
    >
      <span aria-hidden>{PRIORITY_ICON[task.priority]}</span>
      {withLabel ? PRIORITY_LABEL[task.priority] : <span className="sr-only">{PRIORITY_LABEL[task.priority]} priority</span>}
    </span>
  )
}

export function DueChip({ task }: { task: Task }) {
  // An iPhone event over several days still on (220, D9): "Until DD.MM.YYYY", never "2d overdue".
  const lastDay = useSpanLastDays()(task.id)
  if (lastDay && lastDay >= todayStr() && task.due_date && task.due_date < todayStr() && task.status !== 'done') {
    return <TonePill tone="neutral" className="shrink-0 tabular-nums">Until {formatDate(lastDay)}</TonePill>
  }
  const due = dueLabel(task)
  if (!due || task.status === 'done' || !task.due_date) return null
  // One due-state → tone map for the whole app (Daily, Home, Work agree).
  const tone = dueTone(task.due_date, false, todayStr(), tomorrowStr())
  return <TonePill tone={tone} className="shrink-0 tabular-nums">{due.text}</TonePill>
}

export function WaitingChip({ text, className }: { text: string; className?: string }) {
  return (
    <TonePill tone="warn" className={cx('max-w-[10rem] shrink-0', className)}>
      <Hourglass aria-hidden className="h-3 w-3 shrink-0" />
      <Truncate>{text}</Truncate>
    </TonePill>
  )
}
