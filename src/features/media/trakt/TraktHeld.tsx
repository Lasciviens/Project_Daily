import { entityModal } from '../../../shared/modals'
import { Button } from '../../../shared/ui'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query'
import { heldLines, heldQuestion } from './heldText'
import { keepHeldTrakt } from './traktApi'
import type { TraktStatus } from './traktTypes'

/** The Trakt card's question: what a sync would remove here and waits for the owner's OK with. Loads when there is one. */
export function TraktHeld({ result, busy, onYes }: { result: NonNullable<TraktStatus['lastResult']>; busy: boolean; onYes: (question: string) => void }) {
  const { heldBack = 0, held, question } = result
  const keep = useMutationWithFeedback({
    action: 'trakt_held_keep',
    successMessage: r => (r.busy ? 'A sync is running — try again in a minute' : r.kept ? 'Kept here. Trakt stays as it is' : 'The question changed meanwhile — look again'),
    mutationFn: keepHeldTrakt,
    invalidates: [qk.trakt.all],
  })
  const review = async (q: string) => {
    if (await entityModal.confirm({ ...heldQuestion(held), confirmLabel: 'Remove them', destructive: true })) onYes(q)
  }
  return (
    <div className="mb-2 flex w-fit flex-col gap-2 rounded-control bg-surface-2 px-3 py-2 text-meta text-fg" data-tone="warn">
      {heldLines(heldBack, held).map(line => <p key={line}>{line}</p>)}
      {question && (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => review(question)} disabled={busy || keep.isPending} tip="Review what would be removed here">Review</Button>
          <Button size="sm" variant="secondary" onClick={() => keep.mutate(question)} disabled={busy || keep.isPending} tip="Keep them here and don't ask about them again">Keep</Button>
        </div>
      )}
    </div>
  )
}
