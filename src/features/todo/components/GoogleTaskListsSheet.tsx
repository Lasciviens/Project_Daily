import { useState } from 'react'
import { AddLine } from '../../../shared/components/AddLine'
import { Sheet } from '../../../shared/components/Sheet'
import { confirmDelete } from '../../../shared/modals'
import { DeleteButton, Skeleton, TonePill, Truncate } from '../../../shared/ui'
import { ownEnter } from '../../../shared/modals/ownEnter'
import {
  useGoogleTaskLists, useCreateGoogleTaskList, useRenameGoogleTaskList, useDeleteGoogleTaskList,
  type GoogleTaskListRow,
} from '../hooks/useGoogleTaskLists'

interface Props {
  open:    boolean
  onClose: () => void
}

function ListRow({ list }: { list: GoogleTaskListRow }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(list.title)
  const rename = useRenameGoogleTaskList()
  const remove = useDeleteGoogleTaskList()

  const keep = () => { setTitle(list.title); setEditing(false) }
  // The field stays until Google answers: a refused name keeps what was typed.
  function save() {
    if (rename.isPending) return
    const trimmed = title.trim()
    if (!trimmed || trimmed === list.title) { keep(); return }
    rename.mutate({ localId: list.id, googleId: list.google_id, title: trimmed }, { onSuccess: () => setEditing(false) })
  }

  function deleteList() {
    // Deleted on Google: there is no Undo, and the question says so.
    void confirmDelete({
      title: `Delete “${list.title}”?`,
      message: 'Tasks in it stay here, un-synced from Google.',
      remove: () => remove.mutateAsync({ localId: list.id, googleId: list.google_id }).then(() => true),
      done: 'List deleted',
    })
  }

  return (
    <div className="row border border-line bg-surface pr-1">
      {editing ? (
        <input
          autoFocus
          aria-label="List name"
          value={title}
          onChange={e => setTitle(e.target.value)}
          onBlur={save}
          {...ownEnter(save, keep)}
          className="input flex-1"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="min-h-[44px] min-w-0 flex-1 text-left text-body text-fg press-feedback"
          title="Tap to rename"
        >
          <Truncate>{list.title}</Truncate>
        </button>
      )}
      {list.is_default && <TonePill tone="accent" className="shrink-0">Default</TonePill>}
      {!list.is_default && (
        <DeleteButton label={`Delete ${list.title}`} onClick={deleteList} disabled={remove.isPending} />
      )}
    </div>
  )
}

// Multi-list management — Phase 2's remaining slice (Phase 1's data model
// already carries google_tasklist_id; this is the UI layer). Deliberately
// kept OUTSIDE UnifiedPlanModal: it manages the lists themselves, not one
// item's fields (a task's own list is the item screen's List row).
export function GoogleTaskListsSheet({ open, onClose }: Props) {
  const { data: lists = [], isLoading } = useGoogleTaskLists()
  const create = useCreateGoogleTaskList()
  const [newTitle, setNewTitle] = useState('')

  function addList() {
    create.mutate(newTitle.trim(), { onSuccess: () => setNewTitle('') })
  }

  return (
    <Sheet open={open} onClose={onClose} title="Google Task lists" size="sm">
      <div className="flex flex-col gap-2 p-4">
        {isLoading && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} rounded="rounded-row" className="h-11" />)}
        {!isLoading && lists.length === 0 && (
          <p className="text-body text-fg-muted">
            No lists synced yet — tap Import in Settings → Subscriptions to pull your Google Task lists.
          </p>
        )}
        {lists.map(l => <ListRow key={l.id} list={l} />)}

        <AddLine value={newTitle} onChange={setNewTitle} onAdd={addList} busy={create.isPending} label="New list name" placeholder="New list name" addLabel="Add list" name="google-list" className="mt-2" />
      </div>
    </Sheet>
  )
}
