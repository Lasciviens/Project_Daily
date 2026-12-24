import { useState } from 'react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button, SegmentedControl } from '../../../shared/ui'
import { useCreateTraktList } from '../trakt/useTraktExtras'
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
  const submit = async () => {
    if (!name.trim() || queueName) return
    try { await create.mutateAsync({ name: name.trim(), items }); onClose(); onCreated?.() } catch { /* toasted */ }
  }
  const manual = mode === 'manual'
  return (
    <ModalShell
      onClose={onClose}
      size={manual ? 'xs' : 'sm'}
      layer="confirm"
      title="New list"
      subtitle={manual ? 'A private list on your Trakt account — you add the titles.' : traktConnected ? 'A private list on your Trakt account, filled with every film from one source on TMDB — new ones are added later.' : 'Every film from one source on TMDB. It is saved here and goes onto Trakt once Trakt is connected.'}
      footer={manual ? <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => { void submit() }} loading={create.isPending} disabled={!name.trim() || queueName}>Create</Button>
      </div> : undefined}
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
              autoFocus
              value={name}
              maxLength={100}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') void submit() }}
              className="input w-full"
              placeholder="e.g. Marvel, Comfort shows"
              aria-describedby={queueName ? 'new-list-queue' : undefined}
            />
            {queueName && <p id="new-list-queue" data-tone="warn" className="tone-text mt-1 text-meta">{QUEUE_NAME_TAKEN}</p>}
          </div>
        ) : (
          <AutoListPicker onCreated={(k, id) => { onAutoCreated?.(k, id); onClose() }} />
        )}
      </div>
    </ModalShell>
  )
}
