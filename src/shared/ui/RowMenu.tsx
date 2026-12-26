import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Menu, MenuButton } from '@headlessui/react'
import { MoreHorizontal } from 'lucide-react'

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
  const look = { className: 'icon-btn text-fg-faint', title: label, 'aria-label': label, children: <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden /> }
  return (
    // A plain element stops the tap: Headless UI skips a handler on its own parts when the tap is a finger's, and the row
    // behind the menu would open too.
    <div className={className} onClick={e => e.stopPropagation()}>
      {built
        ? <Menu><MenuButton ref={button} {...look} />{children()}</Menu>
        : <button type="button" aria-haspopup="menu" aria-expanded={false} onClick={() => setBuilt(true)} onKeyDown={onKeyDown} {...look} />}
    </div>
  )
}
