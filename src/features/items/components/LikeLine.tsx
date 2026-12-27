import { History } from 'lucide-react'
import { MetaLine } from '../../../shared/ui'
import { likeParts, type EarlierItem } from '../earlierItems'
import type { QuickAddResult } from '../quickAdd'

/** Under a quick add with an earlier item picked (256): what comes along besides its title, and Clear to add it plain. */
export function LikeLine({ like, parse, onClear, className }: { like: EarlierItem; parse: QuickAddResult | null; onClear: () => void; className?: string }) {
  const said = { time: parse?.time ?? null, durationMinutes: parse?.durationMinutes ?? null, repeat: parse?.repeat, repeatAfter: parse?.afterDone }
  return (
    <div className={`flex min-w-0 items-start gap-1.5 text-meta text-fg-muted ${className ?? ''}`} aria-live="polite">
      <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-600" aria-hidden />
      <p className="min-w-0 flex-1 break-words">Like last time: <MetaLine as="span" items={likeParts(like, said)} /></p>
      <button type="button" onClick={onClear} className="shrink-0 font-semibold text-accent-600 hover:underline" title="Clear: add it as a plain item">Clear</button>
    </div>
  )
}
