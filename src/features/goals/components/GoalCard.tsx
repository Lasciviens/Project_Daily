import { MenuItem, MenuItems } from '@headlessui/react'
import { ArrowDown, ArrowUp, ListMinus, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { IconButton, Truncate, cx } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { useDragReorderRow } from '../../../shared/ui/dragReorder/dragReorderRow'
import { GOAL_ICON } from '../goalIcons'
import { goalName, standing } from '../goalRules'
import { useCountGoal, useDeleteGoal } from '../hooks/useGoals'
import type { Goal } from '../types'
import { GoalBar, GoalFigure, StandingWords } from './GoalStanding'

/**
 * One goal: its number against its target, the bar with a line where an even pace stands today, and that in words. A
 * tap opens it; it drags by itself to another place. An own goal has its + beside the ⋯ (One less is in there).
 */
export function GoalCard({ goal, today }: { goal: Goal; today: string }) {
  const modal = useEntityModal()
  const count = useCountGoal()
  const del = useDeleteGoal()
  const row = useDragReorderRow(goal.id)
  const Icon = GOAL_ICON[goal.kind]
  const name = goalName(goal), at = standing(goal, today)
  const own = goal.kind === 'own'
  const open = () => modal.open({ kind: 'goal', year: goal.year, id: goal.id })

  return (
    <li {...row.rowProps} data-popup-origin="" className={cx(row.rowClassName, 'card min-w-0', row.dragging && 'shadow-menu')}>
      <button type="button" onClick={open} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" className="flex w-full flex-col gap-1.5 rounded-card px-4 pb-4 pt-3 text-left">
        <span className={cx('flex h-6 w-full items-center gap-2', own ? 'pr-[4.75rem]' : 'pr-9')}>
          {/* While a goal is dragged every card shows the place it gets if it drops now. */}
          {row.dragActive
            ? <span className="count-badge">{row.place + 1}</span>
            : <Icon aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />}
          <Truncate className="text-ui font-semibold text-fg">{name}</Truncate>
        </span>
        <span className="flex w-full items-baseline justify-between gap-3">
          <GoalFigure goal={goal} big />
          <StandingWords goal={goal} standing={at} className="text-body" />
        </span>
        <GoalBar goal={goal} standing={at} className="my-0.5 w-full" />
      </button>
      <div data-no-drag="" className="absolute right-1.5 top-0.5 flex cursor-auto items-center">
        {own && <IconButton label={`+1 ${name}`} size="sm" className="!h-9 !w-9 text-accent-600" onClick={() => count.mutate({ id: goal.id, by: 1 })}><Plus /></IconButton>}
        <RowMenu label={`More for ${name}`}>{() => (
          <MenuItems anchor="bottom end" className="menu w-48 [--anchor-gap:4px]">
            <MenuItem>
              <button type="button" className="menu-item" onClick={open}><Pencil aria-hidden className="h-4 w-4" /> Edit</button>
            </MenuItem>
            {own && goal.tally > 0 && (
              <MenuItem>
                <button type="button" title="One less — take one off the count" className="menu-item" onClick={() => count.mutate({ id: goal.id, by: -1 })}><ListMinus aria-hidden className="h-4 w-4" /> One less</button>
              </MenuItem>
            )}
            {row.index > 0 && (
              <MenuItem>
                <button type="button" className="menu-item" onClick={() => row.move(row.index - 1)}><ArrowUp aria-hidden className="h-4 w-4" /> Move up</button>
              </MenuItem>
            )}
            {row.index < row.count - 1 && (
              <MenuItem>
                <button type="button" className="menu-item" onClick={() => row.move(row.index + 1)}><ArrowDown aria-hidden className="h-4 w-4" /> Move down</button>
              </MenuItem>
            )}
            <div className="menu-sep" />
            <MenuItem>
              <button type="button" className="menu-item is-danger" onClick={() => { void del.run([goal.id], { title: `Delete “${name}”?`, done: `${name} deleted` }) }}>
                <Trash2 aria-hidden className="h-4 w-4" /> Delete
              </button>
            </MenuItem>
          </MenuItems>
        )}</RowMenu>
      </div>
    </li>
  )
}
