import { useMemo, type ReactNode } from 'react'
import { useAllTasks } from '../../todo/hooks/useTodos'
import { useNeedsDecision } from '../../todo/hooks/useNeedsDecision'
import { NeedsDecisionCard } from './NeedsDecisionCard'
import { ToDoItem } from '../../todo/components/ToDoItem'
import { useTickHold } from '../../../shared/hooks/useTickHold'
import { inOldPlace, taskGroups } from '../../todo/taskRules'
import { CheckCircle2 } from 'lucide-react'
import { Rolling, Card, EmptyState, PageBoard, RowList, Skeleton, ToneDot, cx, type Tone } from '../../../shared/ui'
import type { Task } from '../../todo/types'
import { TASKS_BOARD, TASK_SECTION_GROUPS, TASK_SECTIONS, type TaskGroup, type TaskSection } from '../dailyBoards'
import { useSpanLastDays } from '../hooks/useSchedule'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { PHONE_LIST } from '../../todo/phoneRow'
import { useTodayStr } from '../../../shared/hooks/useToday'

// Aggregated "all my tasks" view for the Daily page (dev request "Tasks":
// tasklarımı göremiyorum artık — geçmiş/açık/ilerideki tasklarımı güzel bir UI
// ile göster). Groups every active task by due date; ToDoItem already carries
// the complete checkbox + Cancel (≠ delete) actions. One card on phones and
// narrow pages; on a wide page the groups become columns (dailyBoards.ts).

const GROUP_META: Record<TaskGroup, { title: string; tone: Tone }> = {
  overdue:  { title: 'Overdue', tone: 'danger' },
  openNow:  { title: 'Open now', tone: 'info' },
  today:    { title: 'Today', tone: 'accent' },
  upcoming: { title: 'Upcoming', tone: 'neutral' },
  noDate:   { title: 'No date', tone: 'neutral' },
  done:     { title: 'Done today', tone: 'success' },
}

/** What a column card says when all of its groups are empty. */
const EMPTY_TEXT: Record<TaskSection, string> = {
  decide: '',
  all: '',
  now: 'Nothing overdue or due today.',
  upcoming: 'Nothing upcoming.',
  noDate: 'No undated tasks.',
  done: 'Nothing finished today.',
  later: 'Nothing upcoming, undated or done today.',
  noDateDone: 'No undated tasks, nothing done today.',
}

function Section({ title, tasks, tone }: { title: string; tasks: Task[]; tone: Tone }) {
  const phone = useBreakpoint() === 'phone'
  if (tasks.length === 0) return null
  return (
    <section className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <h3 className={cx('flex items-center gap-2', phone ? 'mb-0.5' : 'mb-1.5 px-1')}>
        <ToneDot tone={tone} />
        <span className="section-label">{title}</span>
        <span className="count-badge"><Rolling>{tasks.length}</Rolling></span>
      </h3>
      <RowList className={phone ? cx('flex flex-col', PHONE_LIST) : 'flex flex-col gap-1'}>
        {tasks.map(t => <ToDoItem key={t.id} task={t} />)}
      </RowList>
    </section>
  )
}

export function TasksPanel() {
  const { data: read, isLoading, isError, isFetching, refetch } = useAllTasks()
  // D8: an unticked iPhone calendar's items are left out of the groups and their counts — in the view only (the read
  // stays as it is: NEVER_HIDES).
  const hidden = useHiddenImport()
  const tasks = useMemo(() => (read ?? []).filter(t => !hidden({ taskId: t.id, scheduleBlockId: t.schedule_block_id })), [read, hidden])
  const today = useTodayStr()

  // The groups come from the task rules every page shares (taskRules.taskGroups).
  // An iPhone event over several days still on is today's, never overdue (220, D9).
  const lastDayOf = useSpanLastDays()
  // A task ticked a moment ago waits in its group; its row shows the real, ticked task.
  const held = useTickHold()
  const g = useMemo(() => {
    const groups = taskGroups(inOldPlace(tasks, held), today, lastDayOf)
    if (held.size === 0) return groups
    const real = new Map(tasks.map(t => [t.id, t]))
    const shown = (ts: readonly Task[]) => ts.map(t => real.get(t.id) ?? t)
    return { overdue: shown(groups.overdue), openNow: shown(groups.openNow), today: shown(groups.today), upcoming: shown(groups.upcoming), noDate: shown(groups.noDate), done: shown(groups.done) }
  }, [tasks, today, lastDayOf, held])
  const decisions = useNeedsDecision(tasks)

  if (isLoading) {
    return (
      <Card className="flex max-w-2xl flex-col gap-1.5">
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-11" rounded="rounded-row" />)}
      </Card>
    )
  }

  // A list that didn't load says so, never "all caught up" (THEME §5).
  if (isError && read === undefined) return <FailedRead what="your tasks" onRetry={() => { void refetch() }} retrying={isFetching} className="max-w-2xl" />

  const empty = g.overdue.length + g.openNow.length + g.today.length
    + g.upcoming.length + g.noDate.length + g.done.length === 0
  if (empty) {
    return <EmptyState bordered className="max-w-2xl" icon={<CheckCircle2 />} title="No tasks" description="You're all caught up — new tasks show up here across every day." />
  }

  const card = (key: TaskSection, className?: string) => {
    const groups = TASK_SECTION_GROUPS[key]
    const empty = groups.every(id => g[id].length === 0)
    return (
      <Card className={className ?? 'flex flex-col gap-3'}>
        <RowList className="flex flex-col gap-3 empty:hidden">
          {groups.map(id => <Section key={id} title={GROUP_META[id].title} tasks={g[id]} tone={GROUP_META[id].tone} />)}
        </RowList>
        {/* An empty column keeps the same heading row (with a 0 badge) as its
            neighbours, so the column tops line up. */}
        {empty && (
          <div>
            {groups.length === 1 && (
              <h3 className="mb-1.5 flex items-center gap-2 px-1">
                <ToneDot tone={GROUP_META[groups[0]].tone} />
                <span className="section-label">{GROUP_META[groups[0]].title}</span>
                <span className="count-badge">0</span>
              </h3>
            )}
            <p className="px-1 text-body text-fg-muted">{EMPTY_TEXT[key]}</p>
          </div>
        )}
      </Card>
    )
  }
  const sections = Object.fromEntries(TASK_SECTIONS.map(k => [k, k === 'decide' ? null : card(k)])) as Record<TaskSection, ReactNode>
  sections.decide = decisions.length > 0 ? <NeedsDecisionCard rows={decisions} /> : null
  sections.all = card('all', 'flex max-w-2xl flex-col gap-3 stagger-in')

  return <PageBoard sections={sections} layout={TASKS_BOARD} />
}
