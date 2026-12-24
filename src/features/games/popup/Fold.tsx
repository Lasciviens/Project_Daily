import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Truncate, cx } from '../../../shared/ui'

// Which folds the owner left open or closed: the next game's popup keeps them (until the app is reloaded).
const left = new Map<string, boolean>()

/** A part of the record behind its heading: closed, it is one calm line that says what is in it. */
export function Fold({ id, title, hint, open: start = false, children }: {
  id: string
  title: string
  /** What is inside, in a few words; shown while it is closed. */
  hint?: string | null
  /** How it stands until the owner has opened or closed it once. */
  open?: boolean
  /** Built only while it is open. */
  children: ReactNode
}) {
  const [open, setOpen] = useState(() => left.get(id) ?? start)
  const toggle = () => { left.set(id, !open); setOpen(!open) }
  return (
    <section aria-label={title} className="rounded-row border border-line">
      <h3>
        <button type="button" onClick={toggle} aria-expanded={open} className="flex min-h-[44px] w-full items-center gap-3 rounded-row px-3 text-left hover:bg-surface-hover">
          <span className="shrink-0 text-body font-semibold text-fg">{title}</span>
          <span className="min-w-0 flex-1 text-right text-meta text-fg-muted">{!open && hint && <Truncate>{hint}</Truncate>}</span>
          <ChevronDown aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform', !open && '-rotate-90')} />
        </button>
      </h3>
      {open && <div className="px-3 pb-3 pt-1">{children}</div>}
    </section>
  )
}
