import { Pin } from 'lucide-react'
import { Truncate } from '../../../shared/ui'
import type { HevyPinnedNote } from '../types.hevy'

/**
 * The cues pinned to an exercise in Hevy (migration 243), in the exercise popup: the owner's own words as typed,
 * oldest first like Hevy. Read-only — they are written, changed and deleted in the Hevy app and follow with the
 * next sync. Nothing is drawn for an exercise with no notes.
 */
export function ExercisePinnedNotes({ notes }: { notes: readonly HevyPinnedNote[] }) {
  if (notes.length === 0) return null
  return (
    <section>
      <p className="section-label mb-1 flex items-center gap-1"><Pin aria-hidden className="h-3 w-3" />Pinned in Hevy</p>
      <ul className="flex flex-col gap-1">
        {notes.map(n => (
          <li key={n.id} className="rounded-row bg-surface-2 px-3 py-1.5">
            <Truncate as="p" lines={3} className="whitespace-pre-line break-words text-body text-fg">{n.content}</Truncate>
          </li>
        ))}
      </ul>
    </section>
  )
}
