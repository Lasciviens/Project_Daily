import { useState, type HTMLAttributes } from 'react'
import { Film } from 'lucide-react'
import { cx } from '../../shared/ui/cx'
import { posterUrl } from './client'

interface PosterProps extends HTMLAttributes<HTMLElement> {
  path: string | null | undefined
  /** TMDB's width: `w92` for a row, `w185` / `w342` for a cover. */
  size: string
}

/**
 * A film's or a show's poster, in the box `className` gives it. With no picture — TMDB has none, or its file is gone —
 * the box holds a film icon on the surface colour (with a hairline: that colour is the page's own in light): the one answer to "no picture" wherever a poster stands.
 */
export function Poster({ path, size, className, ...rest }: PosterProps) {
  const [gone, setGone] = useState<string | null>(null)
  if (path && gone !== path) {
    return <img src={posterUrl(path, size)} alt="" loading="lazy" decoding="async" onError={() => setGone(path)} className={cx('bg-surface-2 object-cover', className)} {...rest} />
  }
  return (
    <span aria-hidden className={cx('grid place-items-center bg-surface-2 text-fg-faint ring-1 ring-inset ring-line', className)} {...rest}>
      <Film className="h-auto w-2/5 max-w-7" />
    </span>
  )
}
