import { X } from 'lucide-react'
import { youTubeEmbedUrl } from '../titleFacts'

/**
 * A trailer playing: YouTube's player on its no-cookie host, loaded only once the owner asked for it, with Close under
 * it. THE player — the title popup (MediaDetailInfo) and the notification center's film and TV panel both render it.
 * The key is checked (YouTube's shape) before it becomes an address; anything else shows nothing.
 */
export function TrailerFrame({ videoKey, onClose }: { videoKey: string; onClose: () => void }) {
  const src = youTubeEmbedUrl(videoKey)
  if (!src) return null
  return (
    <div>
      <div className="relative aspect-video overflow-hidden rounded-row bg-scrim">
        <iframe
          src={src}
          title="Trailer"
          allow="autoplay; fullscreen"
          allowFullScreen
          className="absolute inset-0 h-full w-full"
        />
      </div>
      <button
        type="button"
        onClick={onClose}
        title="Close trailer"
        className="mt-1 flex min-h-[44px] items-center gap-1 text-meta text-fg-muted hover:text-fg"
      >
        <X aria-hidden className="h-3.5 w-3.5" /> Close trailer
      </button>
    </div>
  )
}
