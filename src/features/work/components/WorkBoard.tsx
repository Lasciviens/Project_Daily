import { useState } from 'react'
import {
  DndContext, PointerSensor, TouchSensor, useSensor, useSensors, useDroppable,
  type DragEndEvent, type DragStartEvent, type DragOverEvent,
} from '@dnd-kit/core'
import type { Task, TaskStatus } from '../../todo/types'
import { ChevronDown, Plus } from 'lucide-react'
import { Rolling, RowList, cx } from '../../../shared/ui'
import WorkTaskCard from './WorkTaskCard'
import { BOARD_COLUMNS, asReal, sortTasks, type BoardStatus, type StatusMeta } from './workMeta'
import { isOverdueOn } from '../../todo/taskRules'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { closedOn } from '../../todo/taskRules'
import { todayStr } from '../../../shared/utils/dateUtils'

interface BoardColumnProps {
  col: StatusMeta
  colTasks: Task[]
  /** How many it holds now: a card ticked a moment ago still waits in its column, but counts in Done. */
  count: number
  scope: string
  isDropTarget: boolean
  collapsed: boolean
  focusedTaskIds: string[]
  draggingId: string | null
  onToggleCollapse: () => void
  onStatusChange: (id: string, status: TaskStatus, waitingFor?: string) => void
  onDelete: (id: string) => void
  onEdit: (task: Task, row?: 'waiting') => void
  onFocus: (task: Task) => void
  onMoveToToday: (task: Task) => void
  onAddTask: () => void
}

// Split out so useDroppable (a hook) isn't called inside BOARD_COLUMNS.map's
// callback in the parent — hooks can only run at a component's top level.
function BoardColumn({
  col, colTasks, count, scope, isDropTarget, collapsed, focusedTaskIds, draggingId,
  onToggleCollapse, onStatusChange, onDelete, onEdit, onFocus, onMoveToToday, onAddTask,
}: BoardColumnProps) {
  const isDoneCol = col.id === 'done'
  const { setNodeRef } = useDroppable({ id: col.id })

  return (
    <div
      ref={setNodeRef}
      data-tone={col.tone}
      className={cx(
        'flex min-w-0 flex-col rounded-card border transition-colors',
        isDropTarget
          ? 'border-dashed border-[rgb(var(--tone))] bg-[rgb(var(--tone-soft))]'
          : 'border-line bg-surface-2/60',
      )}
    >
      {/* Column header — tap collapses on phones only */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        className="flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 lg:cursor-default"
      >
        <span className="flex items-center gap-2">
          <span className="tone-dot" aria-hidden />
          <span className="section-label">{col.label}</span>
          <span className="count-badge"><Rolling>{count}</Rolling></span>
        </span>
        <ChevronDown aria-hidden className={cx('h-4 w-4 text-fg-faint transition-transform lg:hidden', collapsed && '-rotate-90')} />
      </button>

      {/* Column body — capped with its own scroll from lg, so a long column
          never pushes the other three off screen. */}
      <div className={cx(
        collapsed ? 'hidden lg:flex' : 'flex',
        'flex-col gap-2 px-2 pb-2 lg:max-h-[max(24rem,calc(100dvh-22rem))] lg:overflow-y-auto',
      )}>
        {colTasks.length === 0 && (
          <p className="py-1.5 pl-1 text-meta text-fg-faint">
            {isDoneCol ? 'Nothing completed today' : isDropTarget ? 'Drop here' : 'No tasks'}
          </p>
        )}
        <RowList scope={scope} className="flex flex-col gap-2 empty:hidden">
          {colTasks.map(task => (
            <WorkTaskCard
              key={task.id}
              task={task}
              accentTone={col.tone}
              onStatusChange={onStatusChange}
              onDelete={onDelete}
              onEdit={onEdit}
              onFocus={onFocus}
              onMoveToToday={onMoveToToday}
              isFocused={focusedTaskIds.includes(task.id)}
              isDragging={task.id === draggingId}
            />
          ))}
        </RowList>
        {!isDoneCol && (
          <button
            type="button"
            onClick={onAddTask}
            className="flex min-h-[44px] items-center justify-center gap-1 rounded-row border border-dashed border-line-strong text-meta font-medium text-fg-muted transition-colors lg:min-h-[36px] [@media(hover:hover)]:hover:border-accent-500 [@media(hover:hover)]:hover:bg-accent-50 [@media(hover:hover)]:hover:text-accent-600"
          >
            <Plus aria-hidden className="h-3.5 w-3.5" /> Add task
          </button>
        )}
      </div>
    </div>
  )
}

interface Props {
  tasks: Task[]                 // already search/priority-filtered by the page
  placed: Task[]                // the same, for places: a task ticked a moment ago as it stood before
  scope: string                 // what the page's lists show (RowList)
  focusedTaskIds: string[]
  onStatusChange: (id: string, status: TaskStatus, waitingFor?: string) => void
  /** A card dropped on a column: no waiting in its place. */
  onDropStatus: (id: string, status: TaskStatus) => void
  onDelete: (id: string) => void
  onEdit: (task: Task, row?: 'waiting') => void
  onFocus: (task: Task) => void
  onMoveToToday: (task: Task) => void
  onAddTask: () => void
}

// True horizontal kanban on desktop (each column scrolls independently);
// stacked collapsible sections on mobile. Overdue is NOT a column — it's a
// property, shown as the alert strip above the board (see WorkPage).
export default function WorkBoard({
  tasks, placed, scope, focusedTaskIds, onStatusChange, onDropStatus, onDelete, onEdit, onFocus, onMoveToToday, onAddTask,
}: Props) {
  // A card the hand moved is where it was dropped: a drop makes both its columns another list, so neither plays it
  // leaving or arriving (RowList).
  const [drops, setDrops] = useState<Partial<Record<TaskStatus, number>>>({})
  const [draggingId,  setDraggingId]  = useState<string | null>(null)
  const [dragOverCol, setDragOverCol] = useState<BoardStatus | null>(null)
  const [mobileCollapsed, setMobileCollapsed] = useState<Partial<Record<BoardStatus, boolean>>>({ done: true })

  // dnd-kit (not native HTML5 draggable) — native drag-and-drop never fires
  // on touch at all, so column-to-column drag was desktop-only in practice.
  // A short tap still opens the edit modal normally since PointerSensor's
  // distance constraint only arms a drag once the pointer actually moves.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  )

  const today = todayStr()
  // An iPhone event over several days still on is never overdue: it stays in its column (220, D9).
  const lastDayOf = useSpanLastDays()
  const columnsOf = (list: readonly Task[]) => Object.fromEntries(
    BOARD_COLUMNS.map(col => {
      let colTasks = list.filter(t => t.status === col.id)
      // Done today = closed today (taskRules), as on Daily and Home.
      if (col.id === 'done') colTasks = colTasks.filter(t => closedOn(t, today))
      // Overdue tasks live in the alert strip, not in To-do/Waiting columns…
      // except in_progress: actively-worked tasks stay visible on the board.
      if (col.id === 'open' || col.id === 'waiting') colTasks = colTasks.filter(t => !isOverdueOn(t, today, lastDayOf(t.id)))
      return [col.id, sortTasks(colTasks)]
    })
  ) as Record<BoardStatus, Task[]>
  const columnTasks = columnsOf(placed)
  const counted = placed === tasks ? columnTasks : columnsOf(tasks)

  function handleDragStart(e: DragStartEvent) {
    setDraggingId(String(e.active.id))
  }

  function handleDragOver(e: DragOverEvent) {
    setDragOverCol((e.over?.id as BoardStatus) ?? null)
  }

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e
    setDraggingId(null)
    setDragOverCol(null)
    if (!over) return
    const from = tasks.find(t => t.id === active.id)?.status
    const to = over.id as BoardStatus
    if (from && from !== to) setDrops(d => ({ ...d, [from]: (d[from] ?? 0) + 1, [to]: (d[to] ?? 0) + 1 }))
    onDropStatus(String(active.id), to)
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => { setDraggingId(null); setDragOverCol(null) }}
    >
      {/* Explicit 4-column kanban from lg, stacked sections below lg. The
          page gives the board its width (workBoard.ts); a column grows to at
          most 28rem so cards never stretch past a readable width. */}
      <div className="flex flex-col gap-2 lg:grid lg:grid-cols-[repeat(4,minmax(0,28rem))] lg:items-start lg:gap-3">
        {BOARD_COLUMNS.map(col => (
          <BoardColumn
            key={col.id}
            col={col}
            colTasks={asReal(columnTasks[col.id], tasks)}
            count={counted[col.id].length}
            scope={`${scope}:${drops[col.id] ?? 0}`}
            isDropTarget={dragOverCol === col.id}
            collapsed={!!mobileCollapsed[col.id]}
            focusedTaskIds={focusedTaskIds}
            draggingId={draggingId}
            onToggleCollapse={() => setMobileCollapsed(prev => ({ ...prev, [col.id]: !prev[col.id] }))}
            onStatusChange={onStatusChange}
            onDelete={onDelete}
            onEdit={onEdit}
            onFocus={onFocus}
            onMoveToToday={onMoveToToday}
            onAddTask={onAddTask}
          />
        ))}
      </div>
    </DndContext>
  )
}
