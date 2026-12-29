import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { AlertTriangle, Check, PanelRightClose, PanelRightOpen, Plus, Zap } from 'lucide-react'
import { useWorkTasks } from '../../todo/hooks/useTodos'
import { useTaskActions } from '../../todo/hooks/useTaskActions'
import { holdTick, releaseTick, useTickHold } from '../../../shared/hooks/useTickHold'
import { useEntityModal } from '../../../shared/modals'
import { Button, IconButton, PageBoard, PageContainer, PageHeader, RowList, Skeleton, TonePill, usePageStep } from '../../../shared/ui'
import WorkBoard from '../components/WorkBoard'
import { NoTasksMatch } from '../components/WorkTaskBits'
import WorkListView from '../components/WorkListView'
import FocusStrip from '../components/FocusStrip'
import OverdueStrip from '../components/OverdueStrip'
import WorkSidebar from '../components/WorkSidebar'
import { WorkHeroArt } from '../components/WorkHeroArt'
import WorkToolbar, { type PrioFilter, type ViewMode } from '../components/WorkToolbar'
import { asReal, matchesSearch, sortTasks } from '../components/workMeta'
import { closedOn, countTasks, isFocusedOpen, isOpenTask, isOverdueOn } from '../../todo/taskRules'
import { STATUS_TONE } from '../../todo/taskTones'
import type { Task, TaskPriority, TaskStatus } from '../../todo/types'
import { railToggleFrom, workLayout, type WorkSection } from '../workBoard'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useTodayStr } from '../../../shared/hooks/useToday'

/** The loading copy of the counts: "N done", "N active", "N overdue" pills' widths. */
const COUNT_ROOM = ['w-[4.5rem]', 'w-[4.75rem]', 'w-[5.5rem]']

function usePersisted<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try { return (localStorage.getItem(key) as T) ?? initial } catch { return initial }
  })
  const set = (v: T) => {
    setValue(v)
    try { localStorage.setItem(key, v) } catch { /* ignore */ }
  }
  return [value, set]
}

export function WorkPage() {
  const { data: read, isLoading, isError, isFetching, refetch } = useWorkTasks()
  // The tasks didn't load: the page says so in their place — never "No tasks", never a 0 nobody read (THEME §5).
  const unread = isError && read === undefined
  // D8: an unticked iPhone calendar's items are left out of the whole page — its counts, columns and week too — in
  // the view only (the read stays as it is: NEVER_HIDES).
  const hidden = useHiddenImport()
  const tasks = useMemo(() => (read ?? []).filter(t => !hidden({ taskId: t.id, scheduleBlockId: t.schedule_block_id })), [read, hidden])
  // An iPhone event over several days still on is never overdue (220, D9).
  const lastDayOf = useSpanLastDays()
  // THE task actions (useTaskActions) — the same as Daily's and Home's rows.
  const act = useTaskActions()
  const today = useTodayStr()

  const modal = useEntityModal()
  const openNew  = useCallback(() => modal.open({ kind: 'task', defaults: { domain: 'work', section: 'today' } }), [modal])

  const [search, setSearch]         = useState('')
  const [prioFilter, setPrioFilter] = useState<PrioFilter>('all')
  const [view, setView]             = usePersisted<ViewMode>('work_view', 'board')
  const [rail, setRail]             = usePersisted<'open' | 'closed'>('work_rail', 'open')

  // A task ticked a moment ago waits, ticked, where it was tapped — its column, Overdue, the focus strip (THEME §7):
  // `placed` holds it as it stood before the tick, for places only; rows and counts use the real task.
  const held = useTickHold()
  const [before, setBefore] = useState<ReadonlyMap<string, Task>>(new Map())
  const placed = useMemo(() => (held.size === 0 ? tasks : tasks.map(t => (t.status === 'done' && held.has(t.id) && before.get(t.id)) || t)), [tasks, held, before])

  // Focus is for work still to do; a closed task leaves it (migration 143).
  const focusedTasks = placed.filter(isFocusedOpen)
  const focusedIds = focusedTasks.map(t => t.id)

  const shows = useCallback((t: Task) => matchesSearch(t, search) && (prioFilter === 'all' || t.priority === prioFilter), [search, prioFilter])
  const filtered = useMemo(() => tasks.filter(shows), [tasks, shows])
  const placedShown = useMemo(() => placed.filter(shows), [placed, shows])

  const isLate = useCallback((t: Task) => isOverdueOn(t, today, lastDayOf(t.id)) && t.status !== 'in_progress', [today, lastDayOf])
  const overdueTasks = useMemo(() => sortTasks(placedShown.filter(isLate)), [placedShown, isLate])

  // The same counts as Daily and Home (taskRules): done = closed today.
  const counts = countTasks(tasks, today, today, t => lastDayOf(t.id))
  const overdueRoom = useRememberedFlag('work:overdue', counts.overdue > 0, !isLoading && !isError)
  // What the page draws of them (a done one only on its day), for the filter's numbers.
  const onPage = (t: Task) => isOpenTask(t) || closedOn(t, today)
  const left = (prio: TaskPriority) => tasks.filter(t => t.priority === prio && matchesSearch(t, search) && onPage(t)).length

  // Cards and rows hand over an id; the actions take the task.
  const byId = useCallback((id: string) => tasks.find(t => t.id === id), [tasks])
  /** A card dropped on a column: it is there at once. */
  const handleDrop = useCallback((id: string, status: TaskStatus) => {
    const task = byId(id)
    if (task) void act.setStatus(task, status)
  }, [act, byId])
  /** A tap: a task marked done waits in its place first. */
  const handleStatusChange = useCallback((id: string, status: TaskStatus) => {
    const task = byId(id)
    if (!task || (status === 'done' && task.status === 'done')) return
    if (status === 'done') {
      setBefore(new Map(before).set(id, task))
      holdTick(id)
    } else releaseTick(id)
    void act.setStatus(task, status)
  }, [act, byId, before])
  const clearFocus = useCallback((id: string) => {
    const task = byId(id)
    if (task?.is_focused) void act.toggleFocus(task)
  }, [act, byId])

  const railOpen = rail === 'open'
  // Another search, priority or view is another list, not rows leaving.
  const scope = `${view}:${prioFilter}:${search}`
  const cardActions = { act, onStatusChange: handleStatusChange }
  const clearFilters = search.trim() !== '' || prioFilter !== 'all' ? () => { setSearch(''); setPrioFilter('all') } : undefined
  // The command bar spans the page's content width, so it measures the same
  // step as the board below it: the rail toggle only exists in Board view
  // where the rail sits beside the work. The header band is the page's width, like every page's.
  const { ref: barRef, step } = usePageStep<HTMLDivElement>()
  const toggleFrom = railToggleFrom(view)
  const canHideRail = toggleFrom != null && (step ?? 1) >= toggleFrom

  const sections: Record<WorkSection, ReactNode> = {
    work: isLoading ? (
      <div className="grid gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} rounded="rounded-card" className="h-64" />)}
      </div>
    ) : (
      <RowList scope={scope} className="flex min-w-0 flex-col gap-4">
        {!unread && <FocusStrip tasks={asReal(focusedTasks, tasks)} onMarkDone={id => handleStatusChange(id, 'done')} onClearFocus={clearFocus} onEdit={act.edit} />}
        {overdueTasks.length > 0 && <OverdueStrip tasks={asReal(overdueTasks, tasks)} count={filtered.filter(isLate).length} scope={scope} focusedTaskIds={focusedIds} {...cardActions} />}
        <WorkToolbar
          view={view}
          onViewChange={setView}
          search={search}
          onSearchChange={setSearch}
          prio={prioFilter}
          onPrioChange={setPrioFilter}
          counts={{ high: left('high'), medium: left('medium'), low: left('low') }}
          shown={filtered.filter(onPage).length}
        />
        {/* The search or the priority left nothing on the page: said once, with Clear, on the board as in the list. */}
        {unread ? <FailedRead what="your work tasks" onRetry={() => { void refetch() }} retrying={isFetching} />
          : view === 'board' && clearFilters && !filtered.some(onPage) ? <NoTasksMatch onClear={clearFilters} /> : view === 'board'
          ? <WorkBoard tasks={filtered} placed={placedShown} scope={scope} focusedTaskIds={focusedIds} filtered={!!clearFilters} onAddTask={openNew} onDropStatus={handleDrop} {...cardActions} />
          : <WorkListView tasks={filtered} placed={placedShown} scope={scope} focusedTaskIds={focusedIds} onClearFilters={clearFilters} onAddTask={openNew} {...cardActions} />}
      </RowList>
    ),
    rail: isLoading ? null : <aside aria-label="Work side panel" className="min-w-0"><WorkSidebar tasks={unread ? null : tasks} /></aside>,
  }

  return (
    <PageContainer className="pt-0 sm:pt-0">
      {/* Sticky command bar: stays put while the board scrolls in <main>. */}
      <div ref={barRef} className="sticky-ground sticky top-0 z-10 -mx-4 mb-4 px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <PageHeader
            className="mb-0 sm:mb-0"
            title="Work"
            art={<WorkHeroArt />}
            subtitle={<span className="hidden sm:inline">{formatWeekdayDate(new Date(), 'long')}</span>}
            actions={
              <>
                {isLoading ? (
                  // The counts' room while the tasks load: done and active always show; overdue only when the last
                  // visit had it — on a phone it wraps the bar onto a second line, and room kept for it on a day
                  // without it dropped the board 40px when the tasks landed (a layout shift either way).
                  <span aria-hidden className="flex items-center gap-1.5">
                    {(overdueRoom ? COUNT_ROOM : COUNT_ROOM.slice(0, 2)).map(w => <Skeleton key={w} rounded="rounded-full" className={`h-5 ${w}`} />)}
                  </span>
                ) : unread ? null : <span className="flex items-center gap-1.5" aria-label="Today at a glance">
                  <TonePill tone={STATUS_TONE.done} className="tabular-nums"><Check aria-hidden className="h-3 w-3" />{counts.done} done</TonePill>
                  <TonePill tone={STATUS_TONE.in_progress} className="tabular-nums"><Zap aria-hidden className="h-3 w-3" />{counts.inProgress} active</TonePill>
                  {counts.overdue > 0 && (
                    <TonePill tone="danger" className="tabular-nums"><AlertTriangle aria-hidden className="h-3 w-3" />{counts.overdue} overdue</TonePill>
                  )}
                </span>}
                <Button size="sm" variant="primary" icon={<Plus />} onClick={openNew} className="ml-auto sm:ml-0">New task</Button>
                {canHideRail && (
                  <IconButton
                    label={railOpen ? 'Hide side panel' : 'Show side panel'}
                    bordered
                    size="sm"
                    onClick={() => setRail(railOpen ? 'closed' : 'open')}
                  >
                    {railOpen ? <PanelRightClose /> : <PanelRightOpen />}
                  </IconButton>
                )}
              </>
            }
          />
      </div>

      <PageBoard sections={sections} layout={workLayout(view, railOpen)} stackGap="gap-5" />
    </PageContainer>
  )
}
