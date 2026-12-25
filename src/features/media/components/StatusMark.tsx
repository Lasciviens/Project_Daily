import { Ban, Check, Clock, ListVideo, Pause, Play, Repeat, type LucideIcon } from 'lucide-react'
import { BUCKET_TONE, markWord, type LibraryBucket } from '../libraryModel'

/** States, not things to press: none of them is a plus, a cross or the icon of a cover's own button (bookmark, remove). */
const ICON: Record<LibraryBucket, LucideIcon> = { completed: Check, watching: Play, paused: Pause, coming: Clock, wishlist: ListVideo, dropped: Ban }

/**
 * How a library status is drawn on a cover, everywhere in Media: a small round icon in the status's tone, top left —
 * the icon says it too, never the colour alone, and the whole word is its tip and what a screen reader hears. The one
 * place to change that (until 24.12.2026 it was a belt across the corner with the word on it).
 */
export function StatusMark({ bucket, rewatch, small }: { bucket: LibraryBucket; /** Watching it again: its own icon and word. */ rewatch?: boolean; /** On a strip's small cover. */ small?: boolean }) {
  const Icon = rewatch ? Repeat : ICON[bucket], word = markWord(bucket, rewatch)
  return (
    <>
      <span
        aria-hidden data-tone={BUCKET_TONE[bucket]} title={word}
        className={`poster-belt absolute grid place-items-center rounded-full shadow ${small ? 'left-1 top-1 h-5 w-5' : 'left-1.5 top-1.5 h-6 w-6'}`}
      >
        <Icon className={small ? 'h-3 w-3' : 'h-3.5 w-3.5'} strokeWidth={2.75} />
      </span>
      <span className="sr-only">{word}</span>
    </>
  )
}
