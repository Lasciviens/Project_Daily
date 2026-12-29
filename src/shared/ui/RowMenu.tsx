import { forwardRef, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { Menu, MenuButton } from '@headlessui/react'
import { MoreHorizontal } from 'lucide-react'
import { useHistoryDismiss } from '../hooks/useHistoryDismiss'
import { cx } from './cx'

/** The ⋯ itself, one size and one grey: a row's (RowMenu), or the button of a menu of its own (`<MenuButton as={MoreButton} label=…>`).
 *  While its menu is open, Back closes the menu and nothing under it — here, so every ⋯ has it. */
export const MoreButton = forwardRef<HTMLButtonElement, { label?: string; className?: string } & ButtonHTMLAttributes<HTMLButtonElement>>(function MoreButton({ label = 'More actions', className, ...rest }, ref) {
  // MenuButton says it with these two; Escape is Headless UI's own way to close it.
  const open = String(rest['aria-expanded']) === 'true', list = rest['aria-controls']
  useHistoryDismiss(open, () => { if (list) document.getElementById(list)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  return <button ref={ref} type="button" {...rest} title={label} aria-label={label} className={cx('icon-btn text-fg-faint', className)}><MoreHorizontal className="h-[18px] w-[18px]" aria-hidden /></button>
})

/** The keys that open a menu button. */
const OPENS: ReadonlySet<string> = new Set(['Enter', ' ', 'ArrowDown', 'ArrowUp'])

/**
 * The ⋯ of a row in a long list. The menu itself is only built at the first tap: a day of forty rows draws forty plain
 * buttons, not forty closed menus. `children` gives its `MenuItems`.
 */
export function RowMenu({ label = 'More actions', className, children }: { label?: string; className?: string; children: () => ReactNode }) {
  const [built, setBuilt] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // The tap that built it opens it.
  useLayoutEffect(() => { if (built) button.current?.click() }, [built])
  // They are the button's own, as on the real one: the row behind opens on Enter too.
  const onKeyDown = (e: KeyboardEvent) => { if (OPENS.has(e.key)) { e.preventDefault(); e.stopPropagation(); setBuilt(true) } }
  return (
    // A plain element stops the tap: Headless UI skips a handler on its own parts when the tap is a finger's, and the row
    // behind the menu would open too.
    <div className={className} onClick={e => e.stopPropagation()}>
      {built
        ? <Menu><MenuButton as={MoreButton} ref={button} label={label} />{children()}</Menu>
        : <MoreButton label={label} aria-haspopup="menu" aria-expanded={false} onClick={() => setBuilt(true)} onKeyDown={onKeyDown} />}
    </div>
  )
}
