import { useState } from 'react'
import { Check } from 'lucide-react'
import { cx } from './cx'

// Not in ui/index.ts: only the pages that finish something carry it.

/**
 * The ✓ of something that is finished: the day's last task, the water goal, every dose, a season (THEME §7 "A quiet
 * finish"). It draws itself when it gets finished here, on screen, and only then: a page opened on a finished day shows it
 * drawn. `of`: what it is about (a day); null while the read has not answered yet. Never for going over something.
 */
export function DoneMark({ done, of, label, className }: { done: boolean; of: string | null; label?: string; className?: string }) {
  // Another day starts over: only what was open here, on this day, can get finished here.
  const [seen, setSeen] = useState({ of, open: of !== null && !done })
  const open = seen.of === of ? seen.open || (of !== null && !done) : of !== null && !done
  if (seen.of !== of || seen.open !== open) setSeen({ of, open })
  if (!done) return null
  return (
    <span data-tone="success" className={cx('tone-text inline-grid shrink-0 [&_svg]:h-3.5 [&_svg]:w-3.5', open && 'motion-check-pop', className)}>
      <Check aria-hidden={!label} aria-label={label} strokeWidth={2.6} />
    </span>
  )
}
