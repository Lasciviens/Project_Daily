import { useState } from 'react'
import { Play } from 'lucide-react'
import { ModalShell } from '../../../../shared/modals'
import { workoutPictures, type WorkoutPicture } from '../../hevyPictures'
import { HevyPicture } from '../HevyPicture'

/**
 * A logged workout's pictures from Hevy (migration 242), in the session popup: small squares of a fixed size, each
 * opening the picture large. A video shows its still with a play mark — it plays in the Hevy app. Every address is
 * checked before it is drawn (`workoutPictures`); a picture that fails to load leaves the row. Nothing is drawn for
 * a workout without pictures.
 */
export function WorkoutPictures({ media, workoutTitle }: { media: unknown; workoutTitle: string }) {
  const [failed, setFailed] = useState<string[]>([])
  // The open picture by its address: the list is read again on every draw.
  const [openUrl, setOpenUrl] = useState<string | null>(null)
  const pictures = workoutPictures(media).filter(p => !failed.includes(p.url))
  if (pictures.length === 0) return null
  const openAt = pictures.findIndex(p => p.url === openUrl)
  const open = openAt >= 0 ? pictures[openAt] : null
  const name = (p: WorkoutPicture, i: number) => `${p.video ? 'Video still' : 'Picture'} ${i + 1} of ${pictures.length}`
  return (
    <section aria-label="Pictures from Hevy">
      <ul className="flex flex-wrap gap-2">
        {pictures.map((p, i) => (
          <li key={p.url}>
            <button type="button" onClick={() => setOpenUrl(p.url)} aria-label={`Show ${name(p, i).toLowerCase()}`}
              title={p.video ? 'A video’s still — the video plays in the Hevy app' : 'Show the picture'}
              className="relative block h-20 w-20 overflow-hidden rounded-row border border-line bg-surface-2">
              <img src={p.url} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async"
                onError={() => setFailed(f => (f.includes(p.url) ? f : [...f, p.url]))} className="h-full w-full object-cover" />
              {p.video && (
                <span className="absolute bottom-1 right-1 rounded-full bg-scrim/60 p-1 text-white">
                  <Play aria-hidden className="h-3 w-3" />
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <ModalShell onClose={() => setOpenUrl(null)} size="md" title={workoutTitle} subtitle={`${name(open, openAt)} · from Hevy`}>
          <div className="flex flex-col gap-2">
            <HevyPicture url={open.url} alt={`${workoutTitle} — ${open.video ? 'video still' : 'picture'} from Hevy`} shape="square" />
            {open.video && <p className="text-center text-meta text-fg-muted">A video’s still — the video plays in the Hevy app.</p>}
          </div>
        </ModalShell>
      )}
    </section>
  )
}
