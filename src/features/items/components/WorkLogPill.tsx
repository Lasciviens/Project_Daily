import { Building2, House } from 'lucide-react'
import { TonePill, cx } from '../../../shared/ui'
import { workLogLine, workLogOf, workLogText } from '../workLog'

/** A work day's log in one short pill — "Office · 08:12–16:05" (222). Nothing when the task has none. Every row that
 *  shows a work item uses this one (Daily's repeat row, a task row, Work's card and list). */
export function WorkLogPill({ details, className }: { details: unknown; className?: string }) {
  const log = workLogOf(details)
  if (!log) return null
  const Icon = log.where === 'home' ? House : Building2
  const text = workLogText(log)
  return (
    <TonePill tone="neutral" className={cx('whitespace-nowrap tabular-nums', className)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden />
      <span aria-hidden>{workLogLine(log)}</span>
      <span className="sr-only">{text}</span>
    </TonePill>
  )
}
