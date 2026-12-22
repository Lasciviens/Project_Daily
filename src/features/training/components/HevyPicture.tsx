import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { hevyPictureUrl } from '../hevyPictures'

/**
 * One workout picture from Hevy, large, in a box whose size is fixed before the picture arrives (nothing moves
 * when it loads; Hevy stores a workout picture inside 800×800, its API docs). The address is checked right here,
 * before it is drawn (`hevyPictureUrl`): anything that is not a picture on Hevy's own picture host shows the "not
 * available" box instead. The request carries no referrer, so Hevy's picture host never learns which page asked.
 */
export function HevyPicture({ url, alt }: { url: string | null | undefined; alt: string }) {
  const safe = hevyPictureUrl(url)
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <div className="mx-auto flex aspect-square h-[min(60dvh,22rem)] max-w-full items-center justify-center overflow-hidden rounded-row border border-line bg-surface-2">
      {safe && failed !== safe ? (
        <img key={safe} src={safe} alt={alt} referrerPolicy="no-referrer" loading="lazy" decoding="async"
          onError={() => setFailed(safe)} className="h-full w-full object-contain" />
      ) : (
        <p className="flex flex-col items-center gap-1 px-3 text-center text-meta text-fg-muted">
          <ImageOff aria-hidden className="h-5 w-5" />
          The picture can’t be shown.
        </p>
      )}
    </div>
  )
}
