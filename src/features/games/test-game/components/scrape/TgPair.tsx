import type { ReactNode } from 'react'
import { cx } from '../../../../../shared/ui'

/**
 * Yours and theirs side by side, big enough to compare on a phone: two boxes of one size, each with its owner's word
 * over it and what is known about it under it. `cover` fills its box and keeps its own shape in it.
 */
export function TgPair({ yours, theirs, size = 'h-44', className }: {
  yours: { cover: ReactNode; text: ReactNode }
  theirs: { cover: ReactNode; text: ReactNode }
  size?: string
  className?: string
}) {
  return (
    <div className={cx('grid grid-cols-2 gap-3', className)}>
      {([['Yours', yours], ['ScreenScraper', theirs]] as const).map(([label, side]) => (
        <div key={label} className="flex min-w-0 flex-col gap-1.5">
          <span className="section-label">{label}</span>
          <span className={cx('relative block w-full overflow-hidden rounded-row border border-line bg-surface-2 p-1.5', size)}>{side.cover}</span>
          <div className="min-w-0">{side.text}</div>
        </div>
      ))}
    </div>
  )
}
