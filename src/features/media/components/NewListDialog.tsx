import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, SegmentedControl } from '../../../shared/ui'
import { useCreateTraktList } from '../trakt/useListChanges'
import type { ListItemRef } from '../trakt/traktApi'
import type { FollowKind } from '../api/followsApi'
import { QUEUE_NAME_TAKEN, isQueueName } from '../trakt/traktQueue'
import { AutoListPicker } from './AutoListPicker'

type Mode = 'manual' | 'auto'

/**
 * New list. Every list is a private Trakt list: you either add titles yourself,
 * or it fills itself from a franchise, studio, keyword or person on TMDB.
 * `auto` offers the second way (the Lists page; not "Add to list", which is
 * about the title in hand); without Trakt only that way is offered, and it
 * waits in the app until Trakt is connected.
 */
export function NewListDialog({ items, onClose, onCreated, auto = false, traktConnected = true, onAutoCreated }: {
  items?: ListItemRef[]
  onClose: () => void
  /** The list is made, with its titles. */
  onCreated?: () => void
  auto?: boolean
  traktConnected?: boolean
  onAutoCreated?: (kind: FollowKind, tmdbId: number) => void
}) {
  const [mode, setMode] = useState<Mode>(auto && !traktConnected ? 'auto' : 'manual')
  const [name, setName] = useState('')
  const create = useCreateTraktList()
  // "Queue" is the Queue's own name: only "+ Queue" puts a title there (it asks about a watched film first, 207).
  const queueName = isQueueName(name)
  const manual = mode === 'manual'
  const close = useGuardedClose(useDirty(name.trim()) && !create.isPending, onClose)
  const problem = useFormProblem(!name.trim() ? 'Give it a name' : queueName ? QUEUE_NAME_TAKEN : null)
  const submit = async () => {
    if (!problem.check()) return
    try { await create.mutateAsync({ name: name.trim(), items }); onClose(); onCreated?.() } catch { /* toasted */ }
  }
  return (
    <ModalShell
      onClose={close}
      onSubmit={manual ? () => { void submit() } : undefined}
      dismissible={!create.isPending}
      size={manual ? 'xs' : 'sm'}
      layer="confirm"
      title="New list"
      subtitle={manual ? 'A private list on your Trakt account — you add the titles.' : traktConnected ? 'A private list on your Trakt account, filled with every film from one source on TMDB — new ones are added later.' : 'Every film from one source on TMDB. It is saved here and goes onto Trakt once Trakt is connected.'}
      footer={manual ? <FormFooter onCancel={close} busy={create.isPending} problem={problem.shown}>
        <Button variant="primary" onClick={() => { void submit() }} loading={create.isPending}>Add</Button>
      </FormFooter> : undefined}
    >
      <div className="flex flex-col gap-3">
        {auto && traktConnected && (
          <SegmentedControl<Mode> value={mode} onChange={setMode}
            options={[{ value: 'manual', label: 'I add titles' }, { value: 'auto', label: 'Fill automatically' }]} />
        )}
        {manual ? (
          <div>
            <label htmlFor="new-list-name" className="field-label">Name</label>
            <input
              id="new-list-name"
              autoFocus data-autofocus
              value={name}
              maxLength={100}
              onChange={e => setName(e.target.value)}
              className="input w-full"
              placeholder="e.g. Marvel, Comfort shows"
              aria-invalid={!!problem.shown || undefined}
            />
          </div>
        ) : (
          <AutoListPicker onCreated={(k, id) => { onAutoCreated?.(k, id); onClose() }} />
        )}
      </div>
    </ModalShell>
  )
}
