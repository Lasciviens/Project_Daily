import type { ReactNode } from 'react'
import { FoldArrow, cx } from '../../../shared/ui'

/** A part of a card that opens in place, as a row of its own: its words, then ⌄ / ⌃ at the right end (Training and Health). */
export function FoldRow({ open, onClick, tip, className, children }: { open: boolean; onClick: () => void; tip?: string; className?: string; children: ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} title={tip}
      className={cx('flex min-h-[44px] w-full items-center gap-2 rounded-row text-left text-meta font-semibold text-fg-2 hover:text-fg', className)}>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">{children}</span>
      <FoldArrow open={open} />
    </button>
  )
}
