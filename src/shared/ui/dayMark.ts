import { cx } from './cx'

/**
 * How a day's number is marked, on the date picker, the week strips and the month pages alike (owner, 26.12.2026, with a
 * picture of the date picker): the chosen day a filled circle in the text colour, today the accent on its soft circle.
 */
export const dayMark = ({ chosen, today }: { chosen?: boolean; today?: boolean }) =>
  chosen ? 'bg-fg font-semibold text-surface' : today ? 'bg-accent-50 font-semibold text-accent-600' : ''

/** The number's round place; add its size and its text class. */
export const dayCircle = (mark: { chosen?: boolean; today?: boolean }, className?: string) =>
  cx('grid aspect-square place-items-center rounded-full tabular-nums transition-colors', dayMark(mark), className)
