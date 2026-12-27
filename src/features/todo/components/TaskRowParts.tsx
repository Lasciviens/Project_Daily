import type { ReactNode } from 'react'
import { AlertTriangle, Dumbbell, Repeat } from 'lucide-react'
import { Struck, ToneDot, TonePill, Truncate, cx } from '../../../shared/ui'
import { formatDate, windowRangeLabel } from '../../../shared/utils/dateFormat'
import { tomorrowStr } from '../../../shared/utils/dateUtils'
import { ItemImportMark } from '../../calendar/imports/ImportMark'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { WorkLogPill } from '../../items/components/WorkLogPill'
import { spanText } from '../../items/itemRules'
import { afterDoneText, comesBack } from '../afterDone'
import { DOMAIN_LABEL } from '../domainColors'
import { dueLabel, isOpenTask, isOverdueOn, isTrainingTask } from '../taskRules'
import { DOMAIN_TONE, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, dueTone, priorityWord } from '../taskTones'
import type { Task } from '../types'
import { TaskLabelPills } from './TaskLabelPills'
import { useTodayStr } from '../../../shared/hooks/useToday'

// What a task's row shows, one look on every list (THEME §5 "One look per job"): the To do row (ToDoItem) draws all of
// it; Work's list and cards and a project's tasks draw the parts they need.

/** One day of an iPhone event over several days ("Day 2 of 5"; 220, D9). */
export type TaskSpan = { n: number; of: number; last: string } | null

/** Its priority: a dot in its tone; the word is its tip and what a screen reader hears. */
export function PriorityDot({ task, className }: { task: Task; className?: string }) {
  return (
    <span role="img" aria-label={priorityWord(task)} title={priorityWord(task)} className={cx('flex', className)}>
      <ToneDot tone={PRIORITY_TONE[task.priority]} />
    </span>
  )
}

/** It comes back after it is done (256): a repeat's mark on an open one, its rule in the tip. */
function BackMark({ task }: { task: Task }) {
  const rule = isOpenTask(task) ? comesBack(task) : null
  if (!rule) return null
  const words = `Comes back ${afterDoneText(rule)}`
  return <span role="img" aria-label={words} title={words} className="mt-[3px] flex shrink-0 text-fg-muted"><Repeat aria-hidden className="h-3.5 w-3.5" /></span>
}

/** The priority's dot, the title, the marks of one that repeats after done and of an iPhone event. */
export function TaskTitle({ task, justDone, before, lines, compact = false }: {
  task: Task
  /** Ticked here a moment ago (useTickHold): the line crosses it. */
  justDone?: boolean
  /** In front of the words: Work's focus. */
  before?: ReactNode
  /** Cut after so many lines (a card); a row shows it whole. */
  lines?: 2 | 3
  /** The phone's row: its priority is the ring's tone and name (`priorityMark`), not a dot of its own. */
  compact?: boolean
}) {
  const isDone = task.status === 'done'
  const closed = isDone || task.status === 'cancelled'
  const look = cx('text-body leading-snug transition-colors duration-200', closed ? 'text-fg-faint' : 'text-fg')
  const words = <>{before}<Struck done={closed} now={isDone && justDone}>{task.title}</Struck></>
  return (
    // items-start keeps the priority dot beside a wrapped title's FIRST line.
    <span className="flex items-start gap-2">
      {!compact && <PriorityDot task={task} className="mt-[6px]" />}
      {lines ? <Truncate lines={lines} fullText={task.title} className={look}>{words}</Truncate> : <span className={look}>{words}</span>}
      <BackMark task={task} />
      {/* An iPhone event: its small mark beside the title, as a repeat's icon (no pill of its own). */}
      <ItemImportMark refs={{ taskId: task.id, scheduleBlockId: task.schedule_block_id }} className="mt-[5px]" />
    </span>
  )
}

/** When it is due, or the days it runs over; ⚠ when it is overdue. */
export function TaskDuePill({ task, span = null }: { task: Task; span?: TaskSpan }) {
  const today = useTodayStr()
  // An iPhone event over several days is never overdue while it lasts (220, D9).
  const lastDayOf = useSpanLastDays()
  const lastDay = span?.last ?? lastDayOf(task.id)
  const late = isOverdueOn(task, today, lastDay)
  // A span still on: which of its days this is (the day plan), else "Until 12.12.2026" — never "2d overdue".
  const spanWords = span ? spanText(span) : lastDay && !late && task.due_date && task.due_date < today ? `Until ${formatDate(lastDay)}` : null
  if (spanWords) return <TonePill tone="neutral" className="tabular-nums">{spanWords}</TonePill>
  if (!task.due_date) return null
  // A windowed task (start_date + due_date) shows ONE range chip INSTEAD
  // of the due chip — never both (a second chip starves the title on a
  // 393px screen). Colour and the overdue mark still come from due_date.
  const text = task.start_date ? windowRangeLabel(task.start_date, task.due_date) : dueLabel(task)?.text
  if (!text) return null
  return (
    <TonePill tone={dueTone(task.due_date, task.status === 'done', today, tomorrowStr())} className="tabular-nums">
      {late && <AlertTriangle className="h-3 w-3" aria-label="Overdue" />}
      {text}
    </TonePill>
  )
}

/** Under the title: its status when it isn't plainly open, its area, when it is due, its labels, a work day's log. */
export function TaskPills({ task, carried = false, span, area = true, compact = false, children }: {
  task: Task; carried?: boolean; span?: TaskSpan
  /** Its area; off on a page that has only one (Work). */
  area?: boolean
  /** The phone's row: the same facts as one line of words, each in its tone (`.pill-line`). */
  compact?: boolean
  /** A list's own, after the due. */
  children?: ReactNode
}) {
  const training = isTrainingTask(task)
  return (
    <div className={compact ? 'pill-line empty:hidden' : 'ml-4 mt-1 flex flex-wrap items-center gap-1.5 empty:hidden'}>
      {task.status === 'cancelled' && (!training && task.closed_reason === 'missed'
        // 220 (D5): an iPhone event whose last day passed unticked closes as missed — as a repeat's day reads.
        ? <TonePill tone="danger">Missed</TonePill>
        : <TonePill tone="neutral">{training ? 'Skipped' : 'Cancelled'}</TonePill>)}
      {/* Waiting and In progress (set on Work) show here too: a waiting
          task counts as open everywhere (taskRules). */}
      {(task.status === 'waiting' || task.status === 'in_progress') && (
        <TonePill tone={STATUS_TONE[task.status]}>{STATUS_LABEL[task.status]}</TonePill>
      )}
      {training
        ? <TonePill tone={DOMAIN_TONE[task.domain]}><Dumbbell className="h-3 w-3" aria-hidden />Training</TonePill>
        : area && <TonePill tone={DOMAIN_TONE[task.domain]}>{DOMAIN_LABEL[task.domain]}</TonePill>}
      {carried ? <TonePill tone="warn">On today</TonePill> : <TaskDuePill task={task} span={span} />}
      {children}
      <TaskLabelPills task={task} />
      <WorkLogPill details={task.details} />
    </div>
  )
}
