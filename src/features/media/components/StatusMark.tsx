import { Ban, Check, Clock, ListVideo, Pause, Play, Repeat, type LucideIcon } from 'lucide-react'
import { CoverMark } from '../../../shared/ui'
import { BUCKET_TONE, markWord, type LibraryBucket } from '../libraryModel'

/** States, not things to press: none of them is a plus, a cross or the icon of a cover's own button (bookmark, remove). */
const ICON: Record<LibraryBucket, LucideIcon> = { completed: Check, watching: Play, paused: Pause, coming: Clock, wishlist: ListVideo, dropped: Ban }

/** A library status on a cover, everywhere in Media (`CoverMark`: a round icon in the status's tone). Until 24.12.2026 it was a belt across the corner. */
export function StatusMark({ bucket, rewatch, small }: { bucket: LibraryBucket; /** Watching it again: its own icon and word. */ rewatch?: boolean; /** On a strip's small cover. */ small?: boolean }) {
  return <CoverMark icon={rewatch ? Repeat : ICON[bucket]} tone={BUCKET_TONE[bucket]} word={markWord(bucket, rewatch)} small={small} />
}
