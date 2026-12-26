import { RotateCcw } from 'lucide-react'
import { Button } from '../../../../../shared/ui'
import type { useFixAll } from './useFixAll'

/** Why Fix all waits: which games it must not ask about again could not be read. Beside both its buttons. */
export function MissesUnread({ fix }: { fix: Pick<ReturnType<typeof useFixAll>, 'unread' | 'readAgain' | 'reading'> }) {
  if (!fix.unread) return null
  return (
    <div className="mt-1 flex items-center justify-between gap-3">
      <p role="status" className="min-w-0 text-meta text-fg-2">Which games were not found last time could not be read, so Fix all waits.</p>
      <Button size="sm" variant="ghost" icon={<RotateCcw />} className="relative z-[1] shrink-0" loading={fix.reading} onClick={fix.readAgain}>Try again</Button>
    </div>
  )
}
