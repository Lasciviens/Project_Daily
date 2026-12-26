import type { ReactNode } from 'react'
import { MenuItem, MenuItems } from '@headlessui/react'
import {
  ArrowDown, ArrowUp, Ban, CalendarArrowUp, CalendarClock, Check, CornerDownRight, ListTree, Pencil, RotateCcw,
  SkipForward, Trash2, Undo2,
} from 'lucide-react'
import { Truncate, cx } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { GoogleTaskLinkButtons, GoogleTaskLinkMenuItems } from './GoogleTaskLinks'
import type { Task } from '../types'

/** A list's own lines among a task's actions: Work's Focus and steps, a project's phases to move to. */
export interface ExtraActions {
  /** Small capitals over them ("Move to"). */
  label?: string
  lines: { key: string; icon: ReactNode; label: string; /** The whole of a short label. */ tip?: string; onClick: () => void }[]
}

export interface ToDoItemActionHandlers {
  onEdit:        () => void
  onSetParent:   () => void
  onMoveToList:  () => void
  onCancel:      () => void
  onReopen:      () => void
  onDelete:      () => void
  /** An overdue item (taskRules.movesToToday): moves its slot and its due to today. */
  onMoveToToday?: () => void
  /** A row with no tick of its own (a carried row on its old day): Mark done in the menu. */
  onMarkDone?:  () => void
  onMoveUp?:     () => void
  onMoveDown?:   () => void
  canMoveUp?:    boolean
  canMoveDown?:  boolean
  busy:          boolean
  /** A planned training session: Move instead of nothing, Skip (with a
   *  reason) instead of Cancel, Undo skip instead of Reopen — the same
   *  actions as the session popup (training/useTrainingPlanActions). No
   *  `onUndoSkip`: a skip after its week (167) — Move instead. */
  training?:     { onMove: () => void; onSkip: () => void; onUndoSkip?: () => void }
  extra?:        ExtraActions
}

interface Props extends ToDoItemActionHandlers {
  task: Task
  /** When it shows; default: the hover strip from `lg` where there is a mouse, the ⋯ everywhere else. */
  className?: string
}

// Mobile: ONE 44px ⋯ menu instead of up to five side-by-side icon buttons —
// those held ~136px of a 393px row and starved the title down to ~101px (a
// normal title wrapped to six lines). Every action stays reachable; the row
// tap is the fast path to edit (a training session's row opens the session,
// so Edit here is how its task is edited).
export function ToDoItemMenu({ task, className = 'lg:[@media(hover:hover)]:hidden', ...h }: Props) {
  const isCancelled = task.status === 'cancelled'
  // A repeat's day: Cancel skips that day of the repeat (useTaskActions → useRepeatDay).
  const repeatDay = !!(task.schedule_block_id && task.occurrence_date)
  return (
    <RowMenu className={cx('shrink-0', className)}>{() => (
        <MenuItems
          anchor="bottom end"
          className="menu w-52 [--anchor-gap:4px]"
        >
          <Item icon={<Pencil />} onClick={h.onEdit}>Edit</Item>
          {h.onMarkDone && <Item icon={<Check />} onClick={h.onMarkDone} disabled={h.busy}>Mark done</Item>}
          {h.onMoveToToday && <Item icon={<CalendarArrowUp />} onClick={h.onMoveToToday} disabled={h.busy}>To today</Item>}
          {h.training && !isCancelled && task.status !== 'done' && <Item icon={<CalendarClock />} onClick={h.training.onMove}>Move</Item>}
          {h.onMoveUp && <Item icon={<ArrowUp />} onClick={h.onMoveUp} disabled={!h.canMoveUp}>Move up</Item>}
          {h.onMoveDown && <Item icon={<ArrowDown />} onClick={h.onMoveDown} disabled={!h.canMoveDown}>Move down</Item>}
          {h.extra && h.extra.lines.length > 0 && (
            <>
              {h.extra.label && <><div className="menu-sep" /><p className="menu-label">{h.extra.label}</p></>}
              {h.extra.lines.map(l => <Item key={l.key} icon={l.icon} onClick={l.onClick} disabled={h.busy} tip={l.tip}>{l.label}</Item>)}
              {h.extra.label && <div className="menu-sep" />}
            </>
          )}
          <Item icon={<CornerDownRight />} onClick={h.onSetParent}>Set parent</Item>
          <Item icon={<ListTree />} onClick={h.onMoveToList}>Move to list</Item>
          <GoogleTaskLinkMenuItems task={task} />
          {/* Cancel keeps a record, unlike Delete. Reopen re-fires migration
              071's "un-cancelled" trigger branch, which enqueues a fresh outbox
              'create' since Google Tasks has no undelete of its own. */}
          {h.training
            ? (!isCancelled
                ? task.status !== 'done' && <Item icon={<SkipForward />} onClick={h.training.onSkip} disabled={h.busy}>Skip</Item>
                : h.training.onUndoSkip
                  ? <Item icon={<Undo2 />} onClick={h.training.onUndoSkip} disabled={h.busy}>Undo skip</Item>
                  : <Item icon={<CalendarClock />} onClick={h.training.onMove} disabled={h.busy}>Move</Item>)
            : (!isCancelled
                ? <Item icon={<Ban />} onClick={h.onCancel} disabled={h.busy}>{repeatDay ? 'Skip this day' : 'Cancel task'}</Item>
                : <Item icon={<RotateCcw />} onClick={h.onReopen} disabled={h.busy}>Reopen</Item>)}
          <div className="menu-sep" />
          <Item icon={<Trash2 />} onClick={h.onDelete} disabled={h.busy} danger>Delete</Item>
        </MenuItems>
    )}</RowMenu>
  )
}

function Item({ icon, onClick, disabled, danger, tip, children }: {
  icon: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; tip?: string; children: string
}) {
  return (
    <MenuItem disabled={disabled}>
      <button
        type="button" onClick={onClick} title={tip}
        className={cx('menu-item data-[disabled]:opacity-40 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0', danger && 'is-danger')}
      >
        <span aria-hidden className="contents">{icon}</span>
        <Truncate className="min-w-0">{children}</Truncate>
      </button>
    </MenuItem>
  )
}

/** Desktop hover strip (lg+ with a mouse); the row itself stays the edit target. */
export function ToDoItemHoverActions({ task, className = 'hidden lg:[@media(hover:hover)]:flex', ...h }: Props) {
  const isCancelled = task.status === 'cancelled'
  // A repeat's day: Cancel skips that day of the repeat (useTaskActions → useRepeatDay).
  const repeatDay = !!(task.schedule_block_id && task.occurrence_date)
  return (
    <div className={cx('shrink-0 items-center gap-0.5', className)}>
      {h.onMoveUp && <HoverBtn label="Move up" onClick={h.onMoveUp} disabled={!h.canMoveUp}><ArrowUp /></HoverBtn>}
      {h.onMoveDown && <HoverBtn label="Move down" onClick={h.onMoveDown} disabled={!h.canMoveDown}><ArrowDown /></HoverBtn>}
      {h.onMarkDone && <HoverBtn label="Mark done" onClick={h.onMarkDone} disabled={h.busy}><Check /></HoverBtn>}
      <HoverBtn label="Edit" onClick={h.onEdit}><Pencil /></HoverBtn>
      {h.onMoveToToday && <HoverBtn label="To today: moves its day and its slot" onClick={h.onMoveToToday} disabled={h.busy}><CalendarArrowUp /></HoverBtn>}
      {h.training && !isCancelled && task.status !== 'done' && <HoverBtn label="Move to another day" onClick={h.training.onMove}><CalendarClock /></HoverBtn>}
      {h.extra?.lines.map(l => <HoverBtn key={l.key} label={l.tip ?? l.label} onClick={l.onClick} disabled={h.busy}>{l.icon}</HoverBtn>)}
      <HoverBtn label="Set parent task" onClick={h.onSetParent}><CornerDownRight /></HoverBtn>
      <HoverBtn label="Move to list" onClick={h.onMoveToList}><ListTree /></HoverBtn>
      <GoogleTaskLinkButtons task={task} />
      {h.training
        ? (!isCancelled
            ? task.status !== 'done' && <HoverBtn label="Skip (asks why)" onClick={h.training.onSkip} disabled={h.busy}><SkipForward /></HoverBtn>
            : h.training.onUndoSkip
              ? <HoverBtn label="Undo skip" onClick={h.training.onUndoSkip} disabled={h.busy}><Undo2 /></HoverBtn>
              : <HoverBtn label="Move to another day" onClick={h.training.onMove} disabled={h.busy}><CalendarClock /></HoverBtn>)
        : (!isCancelled
            ? <HoverBtn label={repeatDay ? 'Skip this day of the repeat' : 'Cancel (keeps a record, unlike Delete)'} onClick={h.onCancel} disabled={h.busy}><Ban /></HoverBtn>
            : <HoverBtn label="Reopen (re-creates it on Google Tasks if connected)" onClick={h.onReopen} disabled={h.busy}><RotateCcw /></HoverBtn>)}
      <HoverBtn label="Delete" onClick={h.onDelete} disabled={h.busy} danger><Trash2 /></HoverBtn>
    </div>
  )
}

function HoverBtn({ label, onClick, disabled, danger, children }: {
  label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode
}) {
  return (
    <button
      type="button" title={label} aria-label={label} disabled={disabled}
      onClick={e => { e.stopPropagation(); onClick() }}
      className={cx(
        'grid h-7 w-7 place-items-center rounded-control text-fg-faint transition-colors hover:bg-surface-hover disabled:opacity-30 [&_svg]:h-3.5 [&_svg]:w-3.5',
        danger ? 'hover:text-danger' : 'hover:text-fg',
      )}
    >
      <span aria-hidden className="contents">{children}</span>
    </button>
  )
}
