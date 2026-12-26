import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cx } from '../ui'
import { num } from '../utils/number'

const TURN = 'grid h-11 w-10 place-items-center rounded-full transition-colors disabled:opacity-35 [@media(hover:hover)]:hover:enabled:bg-white/15'

/**
 * From one title to the next inside a popup: "3 / 28" top left and ‹ › in one pill beside the ×, over the popup's picture.
 * `plain`: a popup without a picture, both in its heading. The popup's own ← and → keys do the same.
 */
export function TitleSteps({ position, total, onPrev, onNext, what, plain, mark }: {
  position: number; total: number; onPrev?: () => void; onNext?: () => void
  /** "game": the tips read "Previous game". */
  what: string
  plain?: boolean
  /** After the count, in a `plain` one: how this one stands ("✓" saved). */
  mark?: ReactNode
}) {
  const skin = plain ? 'bg-surface-2 text-fg' : 'bg-scrim/55 text-white'
  const turn = (dir: 'Previous' | 'Next', go?: () => void) => (
    <button type="button" onClick={go} disabled={!go} aria-label={`${dir} ${what}`} title={`${dir} ${what} (${dir === 'Previous' ? '←' : '→'})`} className={cx(TURN, plain && '[@media(hover:hover)]:hover:enabled:bg-surface-hover')}>
      {dir === 'Previous' ? <ChevronLeft aria-hidden className="h-[18px] w-[18px]" /> : <ChevronRight aria-hidden className="h-[18px] w-[18px]" />}
    </button>
  )
  const count = `${num(position)} / ${num(total)}`
  const pill = <span className={cx('flex rounded-full', skin, !plain && 'absolute right-16 top-2')}>{turn('Previous', onPrev)}{turn('Next', onNext)}</span>
  if (plain) return <span className="flex items-center gap-2"><span className="text-meta font-semibold tabular-nums text-fg-muted">{count}{mark}</span>{pill}</span>
  return (
    <>
      <span className={cx('absolute left-3 top-3 rounded-full px-2 py-0.5 text-micro font-semibold tabular-nums [@media(max-height:499px)]:left-auto [@media(max-height:499px)]:right-[9.75rem]', skin)}>{count}</span>
      {pill}
    </>
  )
}
