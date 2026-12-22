import { useState } from 'react'
import { Play } from 'lucide-react'
import { ModalShell } from '../../../../shared/modals'
import { Button } from '../../../../shared/ui'
import { useHevyWorkoutPictures } from '../../hooks/useHevyWorkouts'
import { workoutPictureKinds, type WorkoutPicture } from '../../hevyPictures'
import { HevyPicture } from '../HevyPicture'

const SQUARE = 'relative block h-20 w-20 overflow-hidden rounded-row border border-line bg-surface-2'

function PlayMark() {
  return (
    <span className="absolute bottom-1 right-1 rounded-full bg-scrim/60 p-1 text-white">
      <Play aria-hidden className="h-3 w-3" />
    </span>
  )
}

/**
 * A logged workout's pictures from Hevy (migration 243), in the session popup: small squares of a fixed size, each
 * opening the picture large. A video shows its still with a play mark — it plays in the Hevy app.
 *
 * The workout's own row only says how many pictures there are and which are video stills (`media_kinds`): the
 * frames are drawn from that at once, so nothing moves when the pictures arrive. The addresses are not in any
 * table the browser can read (the lead's decision, 22.12.2026 — hevyPictures.ts): they are asked from hevy-api
 * when the popup shows a workout that has pictures, never for one without, checked before they are drawn, and
 * forgotten when the popup closes. A picture that fails to load leaves its frame empty.
 */
export function WorkoutPictures({ workoutId, kinds, workoutTitle }: { workoutId: string; kinds: unknown; workoutTitle: string }) {
  const frames = workoutPictureKinds(kinds)
  const pictures = useHevyWorkoutPictures(workoutId, frames.length > 0)
  const [failed, setFailed] = useState<string[]>([])
  // The open picture by its address: the list is read again on every draw.
  const [openUrl, setOpenUrl] = useState<string | null>(null)
  if (frames.length === 0) return null

  if (pictures.isError) {
    return (
      <div className="flex h-20 items-center gap-3">
        <p className="text-meta text-fg-muted">Couldn’t load this workout’s pictures.</p>
        <Button size="sm" onClick={() => { void pictures.refetch() }}>Try again</Button>
      </div>
    )
  }
  const loaded: WorkoutPicture[] = pictures.data ?? []
  // While loading: the frames the row promised. Once loaded: what really came (a workout put back by Undo keeps
  // its kinds but not its pictures — then the row closes).
  const count = pictures.isPending ? frames.length : loaded.length
  if (count === 0) return null
  const openAt = loaded.findIndex(p => p.url === openUrl)
  const open = openAt >= 0 ? loaded[openAt] : null
  const name = (video: boolean, i: number) => `${video ? 'Video still' : 'Picture'} ${i + 1} of ${count}`
  return (
    <section aria-label="Pictures from Hevy" aria-busy={pictures.isPending}>
      <ul className="flex flex-wrap gap-2">
        {Array.from({ length: count }, (_, i) => {
          const p = loaded[i]
          const video = p ? p.video : frames[i] === 'video'
          if (!p || failed.includes(p.url)) {
            return <li key={i} className={`${SQUARE} ${p ? '' : 'skeleton'}`} aria-hidden>{video && <PlayMark />}</li>
          }
          return (
            <li key={i}>
              <button type="button" onClick={() => setOpenUrl(p.url)} aria-label={`Show ${name(video, i).toLowerCase()}`}
                title={video ? 'A video’s still — the video plays in the Hevy app' : 'Show the picture'} className={SQUARE}>
                <img src={p.url} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async"
                  onError={() => setFailed(f => (f.includes(p.url) ? f : [...f, p.url]))} className="h-full w-full object-cover" />
                {video && <PlayMark />}
              </button>
            </li>
          )
        })}
      </ul>
      {open && (
        <ModalShell onClose={() => setOpenUrl(null)} size="md" title={workoutTitle} subtitle={`${name(open.video, openAt)} · from Hevy`}>
          <div className="flex flex-col gap-2">
            <HevyPicture url={open.url} alt={`${workoutTitle} — ${open.video ? 'video still' : 'picture'} from Hevy`} shape="square" />
            {open.video && <p className="text-center text-meta text-fg-muted">A video’s still — the video plays in the Hevy app.</p>}
          </div>
        </ModalShell>
      )}
    </section>
  )
}
