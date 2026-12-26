import type { ReactNode } from 'react'
import { HeadingLink } from '../../../shared/components/HeadingLink'
import { Card, FoldArrow, RefreshButton, Truncate, cx } from '../../../shared/ui'
import type { WidgetState } from '../hooks/useWidgetState'

interface WidgetShellProps {
  title: string
  icon?: ReactNode
  ws: WidgetState
  /** Extra header controls (mode tabs); shown only while expanded. */
  headerRight?: ReactNode
  /** Explicit refresh; the icon spins while `refreshing`. */
  onRefresh?: () => void
  refreshing?: boolean
  /** The way to the feature's own page, by the page's name ("Training ›"). */
  link?: { to: string; page: string }
  children: ReactNode
  className?: string
}

/**
 * The Home widget frame: a Card whose header collapses the body. The widget
 * itself disables its queries while `ws.collapsed`, so a closed card costs
 * nothing. Pull-to-refresh covers routine refreshing; `onRefresh` is for the
 * few widgets where a manual refresh matters (live departures, currency).
 */
export function WidgetShell({ title, icon, ws, headerRight, onRefresh, refreshing, link, children, className }: WidgetShellProps) {
  const bodyId = `widget-${title.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <Card padded={false} className={cx('min-w-0', className)}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 pl-1 pr-2">
        <button
          type="button"
          onClick={ws.toggle}
          aria-expanded={!ws.collapsed}
          aria-controls={bodyId}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-control px-2 text-left"
        >
          {icon != null && (
            <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
          )}
          <Truncate as="h2" className="min-w-0 flex-1 text-lead font-semibold text-fg">{title}</Truncate>
          <FoldArrow open={!ws.collapsed} />
        </button>
        {!ws.collapsed && headerRight != null && <div className="flex items-center">{headerRight}</div>}
        {!ws.collapsed && onRefresh && <RefreshButton what={title.toLowerCase()} onClick={onRefresh} busy={refreshing} />}
        {link && <HeadingLink to={link.to}>{link.page}</HeadingLink>}
      </header>
      {!ws.collapsed && <div id={bodyId} className="px-4 pb-4 sm:px-5 sm:pb-5">{children}</div>}
    </Card>
  )
}
