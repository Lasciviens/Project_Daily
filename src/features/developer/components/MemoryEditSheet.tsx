import { useState } from 'react'
import { ModalShell } from '../../../shared/modals'
import { Button, FormFooter } from '../../../shared/ui'
import { useUpdateMemory } from '../../ai/hooks/useMemory'
import { MemoryFields } from './MemoryFields'
import { draftOf, draftValid } from './memoryMeta'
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

  function handleSave() {
    if (!draftValid(draft)) return
    update.mutate(
      { id: memory.id, patch: { kind: draft.kind, title: draft.title.trim(), content: draft.content.trim() } },
      { onSuccess: onClose },
    )
  }

  return (
    <ModalShell
      onClose={onClose}
      title="Edit memory"
      size="sm"
      dismissible={!update.isPending}
      footer={
        <FormFooter onCancel={onClose}>
          <Button variant="primary" onClick={handleSave} loading={update.isPending} disabled={!draftValid(draft)}>Save</Button>
        </FormFooter>
      }
    >
      <MemoryFields draft={draft} onChange={setDraft} idPrefix="memory-sheet" />
    </ModalShell>
  )
}
