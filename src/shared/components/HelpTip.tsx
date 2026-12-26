import type { ReactNode } from 'react'
import { cx } from '../ui'
import { HoverPeek } from './HoverPeek'
import { INFO_MARK } from './InfoBubble'

/**
 * An ⓘ that explains something in plain words — a `HoverPeek`: opens on
 * hover with a mouse, on tap or click anywhere, and on Enter/Space; Esc or a
 * press elsewhere closes it.
 */
export function HelpTip({ children, label, className }: {
  children: ReactNode
  /** What the ⓘ explains, for screen readers — e.g. "About Reconnect Wi-Fi on wake". */
  label: string
  className?: string
  /** One size since the ⓘ is one look; kept so callers need no change. */
  size?: 'sm' | 'md'
}) {
  return (
    <HoverPeek
      label={label}
      trigger="i"
      panelClassName="w-80 leading-relaxed"
      className={open => cx(INFO_MARK, open && 'bg-surface-hover text-fg', className)}
    >
      {children}
    </HoverPeek>
  )
}
