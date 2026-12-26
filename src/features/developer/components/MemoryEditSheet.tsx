import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter } from '../../../shared/ui'
import { useDeleteMemory, useUpdateMemory } from '../../ai/hooks/useMemory'
import { MemoryFields } from './MemoryFields'
import { draftOf, draftProblem, memoryDeletion } from './memoryMeta'
import type { AiMemory } from '../../ai/api/memoryApi'

interface Props {
  memory: AiMemory
  onClose: () => void
}

export function MemoryEditSheet({ memory, onClose }: Props) {
  const update = useUpdateMemory()
  // Seeded once per mount: the entity adapter keeps the first loaded row, so a
  // background refetch can't overwrite what is being typed.
  const [draft, setDraft] = useState(() => draftOf(memory))
  const remove = useDeleteMemory()
  const busy = update.isPending || remove.busy
  const dirty = useDirty(draft)
  const close = useGuardedClose(dirty && !busy, onClose)
  const problem = useFormProblem(draftProblem(draft))

  function handleSave() {
    if (busy) return
    if (!dirty) { onClose(); return }
    if (!problem.check()) return
    update.mutate(
      { id: memory.id, patch: { kind: draft.kind, title: draft.title.trim(), content: draft.content.trim() } },
      { onSuccess: onClose },
    )
  }
  async function handleDelete() {
    const result = await remove.run([memory.id], memoryDeletion(memory))
    if (result === 'deleted' || result === 'gone') onClose()
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={handleSave}
      title="Edit memory"
      size="sm"
      dismissible={!busy}
      footer={
        <FormFooter onCancel={close} busy={busy} problem={problem.shown} onDelete={() => { void handleDelete() }} deleteLabel="Delete memory">
          <Button variant="primary" onClick={handleSave} loading={update.isPending}>Save</Button>
        </FormFooter>
      }
    >
      <MemoryFields draft={draft} onChange={setDraft} idPrefix="memory-sheet" asked={!!problem.shown} />
    </ModalShell>
  )
}
