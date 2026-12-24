import { useReducer, useState } from 'react'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import { isCoverFailed, reportCoverError } from '../test-game/components/coverCache'
import { PhotoViewer } from './PhotoViewer'

const RETRY_MS = 1200

/** The game's pictures in one row; a tap shows them big. An address that failed once this session is not asked for again. */
export function GameShots({ images, title, fullSize, defer }: {
  images: string[]
  title: string
  /** A larger copy per picture for the viewer (Steam's `path_full`). */
  fullSize: Readonly<Record<string, string>>
  /** Lay the pictures out but ask for nothing yet (still turning through the list). */
  defer: boolean
}) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [retried, setRetried] = useState<ReadonlySet<string>>(() => new Set())
  const [open, setOpen] = useState<number | null>(null)
  const shown = images.filter(u => !isCoverFailed(u))
  if (shown.length === 0) return null
  // One retry per address (a network blip is not a dead link), then it is dropped. A failed picture is never drawn: its
  // box waits empty for the answer.
  const onError = (url: string) => {
    if (reportCoverError(url) === 'retry') window.setTimeout(() => setRetried(s => new Set(s).add(url)), RETRY_MS)
    else bump()
  }
  return (
    <section aria-label={`Pictures of ${title}`}>
      <PagedStrip noun="pictures" className="flex snap-x snap-mandatory gap-2">
        {shown.map((url, i) => (
          <button
            key={url} type="button" onClick={() => setOpen(i)} aria-label={`Open picture ${i + 1} of ${shown.length}`}
            className="aspect-video w-[calc((100%-1rem)/2.4)] shrink-0 snap-start overflow-hidden rounded-row border border-line bg-surface-2 md:w-[calc((100%-1rem)/3)]"
          >
            {!defer && <img key={retried.has(url) ? `${url}#retry` : url} src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={e => { e.currentTarget.style.visibility = 'hidden'; onError(url) }} className="h-full w-full object-cover" />}
          </button>
        ))}
      </PagedStrip>
      <PhotoViewer images={shown.map(u => fullSize[u] ?? u)} index={open} onClose={() => setOpen(null)} onIndex={setOpen} />
    </section>
  )
}
