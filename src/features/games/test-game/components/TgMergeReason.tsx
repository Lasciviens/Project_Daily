import { AlertTriangle } from 'lucide-react'
import type { MergeLoss } from '../tgSureDuplicates'

/**
 * Why a copy is kept and what the merge drops — the same lines in the Duplicates list and in the Compare & merge
 * popup (the words are tgSureDuplicates': `planGroup`'s reason, `mergeLosses`). The owner's own work that would be
 * dropped carries a warning mark.
 */
export function TgMergeReason({ reason, losses, className = '' }: { reason: string | null; losses: readonly MergeLoss[]; className?: string }) {
  return (
    <div className={`flex flex-col gap-1 text-[12.5px] leading-snug ${className}`}>
      <p className="tg-muted">{reason ? `Kept because: ${reason}` : 'Reading the copies…'}</p>
      {losses.map(l => (
        <p key={l.text} className={`flex gap-1.5 ${l.own ? 'text-[var(--tg-text)]' : 'tg-muted'}`}>
          {l.own && <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tg-star)]" />}
          <span>{l.text}</span>
        </p>
      ))}
    </div>
  )
}
