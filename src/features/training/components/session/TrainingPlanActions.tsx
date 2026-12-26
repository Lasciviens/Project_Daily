import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { Button, Truncate, cx } from '../../../../shared/ui'
import { MoreButton } from '../../../../shared/ui/RowMenu'
import { useSessionActionItems, type ExtraAction, type SessionActionItem } from '../../hooks/useSessionActionItems'
import type { SessionStatus } from '../../plan/sessionState'
import type { TrainingPlanRef } from '../../api/trainingPlanApi'

export type { ExtraAction, SessionActionItem }

const isEdit = (i: SessionActionItem) => i.key === 'edit'

/** ⋯ with the given entries (also used for the workout view's own list). */
export function SessionMenu({ items, label = 'Session actions', busy = false }: { items: readonly SessionActionItem[]; label?: string; busy?: boolean }) {
  if (items.length === 0) return null
  const firstDanger = items.findIndex(i => i.danger)
  return (
    // A plain element stops the tap: Headless UI skips a handler on its own parts when the tap is a finger's, and the row
    // behind the menu would open too.
    <div className="shrink-0" onClick={e => e.stopPropagation()}>
      <Menu>
        <MenuButton as={MoreButton} label={label} />
        <MenuItems anchor="bottom end" className="menu w-60 [--anchor-gap:4px]">
          {items.map((i, n) => (
            <div key={i.key} className="contents">
              {n === firstDanger && n > 0 && <div className="menu-sep" role="separator" />}
              <MenuItem disabled={busy}>
                <button type="button" title={i.tip} onClick={i.onSelect} className={cx('menu-item data-[disabled]:opacity-40', i.danger && 'is-danger')}>
                  <span aria-hidden className="shrink-0 [&_svg]:h-4 [&_svg]:w-4">{i.icon}</span>
                  <Truncate>{i.label}</Truncate>
                </button>
              </MenuItem>
            </div>
          ))}
        </MenuItems>
      </Menu>
    </div>
  )
}

/** The popup's buttons for a session: its main actions as buttons. */
export function SessionActionBar({ items, busy = false }: { items: readonly SessionActionItem[]; busy?: boolean }) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((i, n) => (
        <Button key={i.key} size="sm" variant={n === 0 ? 'primary' : 'secondary'} icon={i.icon} onClick={i.onSelect} disabled={busy}>
          {i.label}
        </Button>
      ))}
    </div>
  )
}

/** Every action of a session behind one ⋯ (task rows, agenda rows, Next). */
export function TrainingPlanMenu(props: { plan: TrainingPlanRef; status: SessionStatus; weekly?: { templateId: string } | null; skipId?: string | null; onGone?: () => void; extra?: readonly ExtraAction[]; label?: string }) {
  const { primary, more, busy } = useSessionActionItems(props)
  const extra = (props.extra ?? []).map((e, n) => ({ ...e, key: `extra-${n}` }))
  return <SessionMenu items={[...more.filter(isEdit), ...primary, ...extra, ...more.filter(i => !isEdit(i))]} label={props.label} busy={busy} />
}
