import { entityModal } from '../../../shared/modals'
import { Button } from '../../../shared/ui'
import { heldLines, heldQuestion } from './heldText'
import type { Held } from './traktTypes'

/** The Trakt card's question: what a sync would remove here and waits for the owner's OK with. Loads when there is one. */
export function TraktHeld({ total, held, busy, onApply }: { total: number; held?: Held[]; busy: boolean; onApply: () => void }) {
  const review = async () => {
    if (await entityModal.confirm({ ...heldQuestion(total, held), confirmLabel: 'Remove them', destructive: true })) onApply()
  }
  return (
    <div className="mb-2 flex w-fit flex-col gap-2 rounded-control bg-surface-2 px-3 py-2 text-meta text-fg" data-tone="warn">
      {heldLines(total, held).map(line => <p key={line}>{line}</p>)}
      <Button size="sm" variant="secondary" className="w-fit" onClick={review} disabled={busy} tip="Review what would be removed here">Review</Button>
    </div>
  )
}
