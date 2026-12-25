import { useId, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Card, EmptyState, Truncate, cx } from '../../../../shared/ui'

/**
 * One card of Stats: its title, an optional muted summary on the right, and the content. A container, so what sits
 * inside adapts to the card's own width rather than the viewport's.
 */
export function TgAnalyticsCard({ label, meta, className, children }: {
  label: string
  meta?: ReactNode
  className?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <Card aria-labelledby={id} className={cx('@container flex min-w-0 flex-col', className)}>
      <header className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id={id} className="shrink-0 text-lead font-semibold text-fg">{label}</h2>
        {meta != null && <Truncate as="p" className="text-right text-meta text-fg-muted">{meta}</Truncate>}
      </header>
      {children}
    </Card>
  )
}

/** A card with nothing to plot yet: says why, and what would fill it. */
export function TgAnalyticsEmpty({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
  return <EmptyState icon={<Icon />} title={title} description={hint} />
}
