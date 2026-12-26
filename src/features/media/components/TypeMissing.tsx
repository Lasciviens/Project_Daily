import { FailedRead } from '../../../shared/components/FailedRead'
import { TYPE_NOUN } from '../typePick'
import type { MediaType } from '../types'

/** One type of the two couldn't be read: said over the other's titles, which are there. */
export function TypeMissing({ type, onRetry }: { type: MediaType; onRetry: () => void }) {
  return <FailedRead what={`the ${TYPE_NOUN[type]}`} onRetry={onRetry} className="mb-2" />
}
