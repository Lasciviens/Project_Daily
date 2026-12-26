import { useState, type ReactNode } from 'react'
import { Card, FoldArrow, SkeletonText } from '../ui'

/**
 * A card whose body opens on demand (closed by default). `loading` (the
 * library is still arriving) shows placeholder lines instead of the body, so
 * an open card never claims "nothing here" before it knows.
 */
export function CollapsibleCard({ title, icon, badge, loading = false, children }: {
  title: string
  icon: ReactNode
  badge?: ReactNode
  loading?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Card padded={false}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="flex min-h-[52px] w-full items-center gap-2.5 rounded-card px-4 text-left sm:px-5"
      >
        <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600 [&_svg]:h-4 [&_svg]:w-4">
          {icon}
        </span>
        <span className="flex-1 text-lead font-semibold text-fg">{title}</span>
        {!loading && badge}
        <FoldArrow open={open} />
      </button>
      {open && <div className="px-4 pb-4 sm:px-5 sm:pb-5">{loading ? <SkeletonText lines={3} /> : children}</div>}
    </Card>
  )
}
