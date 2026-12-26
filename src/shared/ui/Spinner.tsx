import { cx } from './cx'

/** Something is busy: the one turning ring, in the text's own colour (a Button's `loading` draws the same). */
export const Spinner = ({ className }: { className?: string }) => (
  <span aria-hidden className={cx('inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none', className)} />
)
