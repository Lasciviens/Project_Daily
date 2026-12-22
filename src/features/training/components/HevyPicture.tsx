import { useState, type ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { cx } from '../../../shared/ui'
import { hevyPictureUrl } from '../hevyPictures'

const BOX = {
  // Hevy stores a workout picture inside 800×800 and a progress picture inside 900×1200 (its API docs).
  square: 'aspect-square h-[min(60dvh,22rem)]',
  portrait: 'aspect-[3/4] h-[min(60dvh,26rem)]',
} as const

/**
 * One picture from Hevy, large, in a box whose size is fixed before the picture arrives (nothing moves when it
 * loads). The address is checked right here, before it is drawn (`hevyPictureUrl`): anything that is not a picture
 * on Hevy's own picture host shows the "not available" box instead. The request carries no referrer, so Hevy's
 * picture host never learns which page asked.
 */
export function HevyPicture({ url, alt, shape, children }: {
  url: string | null | undefined
  alt: string
  shape: keyof typeof BOX
  /** Shown in the box instead of a picture (loading, nothing to show). */
  children?: ReactNode
}) {
  const safe = hevyPictureUrl(url)
  const [failed, setFailed] = useState<string | null>(null)
  const show = safe && failed !== safe && !children
  return (
    <div className={cx('mx-auto flex max-w-full items-center justify-center overflow-hidden rounded-row border border-line bg-surface-2', BOX[shape])}>
      {show ? (
        <img key={safe} src={safe} alt={alt} referrerPolicy="no-referrer" loading="lazy" decoding="async"
          onError={() => setFailed(safe)} className="h-full w-full object-contain" />
      ) : children ?? (
        <p className="flex flex-col items-center gap-1 px-3 text-center text-meta text-fg-muted">
          <ImageOff aria-hidden className="h-5 w-5" />
          The picture can’t be shown.
        </p>
      )}
    </div>
  )
}
