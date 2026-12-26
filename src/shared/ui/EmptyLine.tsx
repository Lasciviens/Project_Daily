import type { ReactNode } from 'react'
import { cx } from './cx'

/** Nothing here, inside a card or a popup: one quiet line, and what to do about it beside it. (A whole page: `EmptyState`.) */
export function EmptyLine({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 py-1', className)}>
      <p className="min-w-0 flex-1 text-body text-fg-muted">{children}</p>
      {action}
    </div>
  )
}
