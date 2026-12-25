import type { ReactNode } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import {
  ArrowDown, ArrowUp, Ban, CalendarArrowUp, CalendarClock, Check, CornerDownRight, ListTree, MoreHorizontal, Pencil, RotateCcw,
  SkipForward, Trash2, Undo2,
} from 'lucide-react'
import { cx } from '../../../shared/ui'
import { GoogleTaskLinkButtons, GoogleTaskLinkMenuItems } from './GoogleTaskLinks'
import type { Task } from '../types'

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
}

interface Props extends ToDoItemActionHandlers {
  task: Task
}

// Mobile: ONE 44px ⋯ menu instead of up to five side-by-side icon buttons —
// those held ~136px of a 393px row and starved the title down to ~101px (a
// normal title wrapped to six lines). Every action stays reachable; the row
// tap is the fast path to edit (a training session's row opens the session,
// so Edit here is how its task is edited).
export function ToDoItemMenu({ task, ...h }: Props) {
  const isCancelled = task.status === 'cancelled'
  // A repeat's day: Cancel skips that day of the repeat (useTaskActions → useRepeatDay).
  const repeatDay = !!(task.schedule_block_id && task.occurrence_date)
  return (
    // A plain element stops the tap: Headless UI skips a handler on its own parts when the tap is a finger's, and the row
    // behind the menu would open too.
    <div className="shrink-0 lg:hidden" onClick={e => e.stopPropagation()}>
      <Menu>
        <MenuButton className="icon-btn text-fg-faint" title="More actions" aria-label="More actions">
          <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden />
        </MenuButton>
        <MenuItems
          anchor="bottom end"
          className="menu w-52 [--anchor-gap:4px]"
        >
          {h.onMarkDone && <Item icon={<Check />} onClick={h.onMarkDone} disabled={h.busy}>Mark done</Item>}
          <Item icon={<Pencil />} onClick={h.onEdit}>Edit</Item>
          {h.onMoveToToday && <Item icon={<CalendarArrowUp />} onClick={h.onMoveToToday} disabled={h.busy}>To today</Item>}
          {h.training && !isCancelled && task.status !== 'done' && <Item icon={<CalendarClock />} onClick={h.training.onMove}>Move…</Item>}
          {h.onMoveUp && <Item icon={<ArrowUp />} onClick={h.onMoveUp} disabled={!h.canMoveUp}>Move up</Item>}
          {h.onMoveDown && <Item icon={<ArrowDown />} onClick={h.onMoveDown} disabled={!h.canMoveDown}>Move down</Item>}
          <Item icon={<CornerDownRight />} onClick={h.onSetParent}>Set parent…</Item>
          <Item icon={<ListTree />} onClick={h.onMoveToList}>Move to list…</Item>
          <GoogleTaskLinkMenuItems task={task} />
          <div className="menu-sep" />
          {/* Cancel keeps a record, unlike Delete. Reopen re-fires migration
              071's "un-cancelled" trigger branch, which enqueues a fresh outbox
              'create' since Google Tasks has no undelete of its own. */}
          {h.training
            ? (!isCancelled
                ? task.status !== 'done' && <Item icon={<SkipForward />} onClick={h.training.onSkip} disabled={h.busy}>Skip…</Item>
                : h.training.onUndoSkip
                  ? <Item icon={<Undo2 />} onClick={h.training.onUndoSkip} disabled={h.busy}>Undo skip</Item>
                  : <Item icon={<CalendarClock />} onClick={h.training.onMove} disabled={h.busy}>Move…</Item>)
            : (!isCancelled
                ? <Item icon={<Ban />} onClick={h.onCancel} disabled={h.busy}>{repeatDay ? 'Skip this day' : 'Cancel task'}</Item>
                : <Item icon={<RotateCcw />} onClick={h.onReopen} disabled={h.busy}>Reopen</Item>)}
          <Item icon={<Trash2 />} onClick={h.onDelete} disabled={h.busy} danger>Delete</Item>
        </MenuItems>
      </Menu>
    </div>
  )
}

function Item({ icon, onClick, disabled, danger, children }: {
  icon: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode
}) {
  return (
    <MenuItem disabled={disabled}>
      <button
        type="button" onClick={onClick}
        className={cx('menu-item data-[disabled]:opacity-40 [&_svg]:h-4 [&_svg]:w-4', danger && 'is-danger')}
      >
        <span aria-hidden className="contents">{icon}</span>
        {children}
      </button>
    </MenuItem>
  )
}

/** Desktop hover strip (lg+ with a mouse); the row itself stays the edit target. */
export function ToDoItemHoverActions({ task, ...h }: Props) {
  const isCancelled = task.status === 'cancelled'
  // A repeat's day: Cancel skips that day of the repeat (useTaskActions → useRepeatDay).
  const repeatDay = !!(task.schedule_block_id && task.occurrence_date)
  return (
    <div className="hidden shrink-0 items-center gap-0.5 lg:flex">
      {h.onMoveUp && <HoverBtn label="Move up" onClick={h.onMoveUp} disabled={!h.canMoveUp}><ArrowUp /></HoverBtn>}
      {h.onMoveDown && <HoverBtn label="Move down" onClick={h.onMoveDown} disabled={!h.canMoveDown}><ArrowDown /></HoverBtn>}
      {h.onMarkDone && <HoverBtn label="Mark done" onClick={h.onMarkDone} disabled={h.busy}><Check /></HoverBtn>}
      <HoverBtn label="Edit" onClick={h.onEdit}><Pencil /></HoverBtn>
      {h.onMoveToToday && <HoverBtn label="To today: moves its day and its slot" onClick={h.onMoveToToday} disabled={h.busy}><CalendarArrowUp /></HoverBtn>}
      {h.training && !isCancelled && task.status !== 'done' && <HoverBtn label="Move to another day" onClick={h.training.onMove}><CalendarClock /></HoverBtn>}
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
