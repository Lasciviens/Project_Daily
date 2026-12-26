import { FailedRead } from '../../../../../shared/components/FailedRead'
import type { useFixAll } from './useFixAll'

/** Why Fix all waits: which games it must not ask about again could not be read. Beside both its buttons. */
export function MissesUnread({ fix }: { fix: Pick<ReturnType<typeof useFixAll>, 'unread' | 'readAgain' | 'reading'> }) {
  if (!fix.unread) return null
  return (
    <FailedRead what="which games were not found last time" title="Which games were not found last time could not be read, so Fix all waits." onRetry={fix.readAgain} retrying={fix.reading} className="relative z-[1]" />
  )
}
