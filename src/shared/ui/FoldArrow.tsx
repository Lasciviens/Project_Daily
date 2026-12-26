import { ChevronDown } from 'lucide-react'
import { cx } from './cx'

/**
 * The arrow of something that opens in place: ⌄ closed, ⌃ open, at the right end of its row. A › only ever means
 * "opens another page or popup".
 */
export function FoldArrow({ open, className }: { open: boolean; className?: string }) {
  return <ChevronDown aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform', open && 'rotate-180', className)} />
}
