import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from './cx'
import { Truncate } from './Truncate'

interface CoverTileProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title' | 'type' | 'children'> {
  title: string
  /** One line under the title: a string is cut to fit, a node lays itself out. Always one line, so a row's titles line up. */
  line?: ReactNode
  /** What the cover's box holds: the picture, its marks and its band (`CoverBand`). The box is the container (cqw). */
  cover: ReactNode
  /** The box's shape: Media's posters are 2:3, a game's box 3:4. */
  aspect?: string
  coverClassName?: string
  /** The facts on the cover's own tooltip (a long press shows them on touch). */
  coverTip?: string
  /** An entity popup opened by the tile grows out of its cover (THEME.md §7). */
  popupOrigin?: boolean
}

/**
 * One cover in a grid: a rounded box with the picture, the title and one line under it (THEME.md §5). The frame that
 * Media's posters (`PosterTile`) and the Games library (`GameTile`) share; what sits on the cover is theirs.
 */
export function CoverTile({ title, line, cover, aspect = 'aspect-[2/3]', coverClassName, coverTip, popupOrigin = true, className, ...button }: CoverTileProps) {
  return (
    <button type="button" className={cx('press-feedback group flex w-full min-w-0 flex-col gap-1 rounded-md text-left focus-visible:outline-accent-500', className)} {...button}>
      <span
        data-popup-origin={popupOrigin ? '' : undefined}
        title={coverTip}
        className={cx('@container relative block', aspect, 'w-full overflow-hidden rounded-md bg-surface-2', coverClassName)}
      >
        {cover}
      </span>
      <Truncate className="px-0.5 text-meta font-medium text-fg">{title}</Truncate>
      {line && (typeof line === 'string'
        ? <Truncate className="px-0.5 text-micro text-fg-muted tabular-nums">{line}</Truncate>
        : <span className="px-0.5 text-micro text-fg-muted tabular-nums">{line}</span>)}
    </button>
  )
}

/** The dark band along the bottom of a cover: white words that read on any picture. */
export function CoverBand({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('absolute inset-x-0 bottom-0 flex items-center gap-2 bg-scrim/75 px-2 py-1 text-micro font-bold text-white tabular-nums', className)}>{children}</span>
}
