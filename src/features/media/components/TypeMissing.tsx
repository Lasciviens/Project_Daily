import { TYPE_NAME } from '../typePick'
import type { MediaType } from '../types'

/** One type of the two couldn't be read: said over the other's titles, which are there. */
export function TypeMissing({ type, onRetry }: { type: MediaType; onRetry: () => void }) {
  return (
    <p role="alert" className="mb-2 text-meta text-fg-muted">
      {TYPE_NAME[type]} couldn't be read. <button type="button" onClick={onRetry} className="min-h-[32px] font-semibold text-accent-600">Try again</button>
    </p>
  )
}
