import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter } from '../../../shared/ui'
import { useCreateHevyRoutineFolder } from '../hooks/useHevyRoutines'
import { HEVY_TITLE_MAX, routineFolderTitle } from '../hevyEnums'

/**
 * Routines → New folder: a routine folder made in Hevy (POST
 * /v1/routine_folders — Hevy puts it first), read back by id and stored
 * here, so the routine editor's Folder list offers it at once.
 */
export function CreateRoutineFolderModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  // The form mounts only while open, so each opening starts blank.
  return open ? <CreateRoutineFolderForm onClose={onClose} /> : null
}

function CreateRoutineFolderForm({ onClose }: { onClose: () => void }) {
  const create = useCreateHevyRoutineFolder()
  const [title, setTitle] = useState('')
  const saving = create.isPending
  const close = useGuardedClose(useDirty(title) && !saving, onClose)
  const checked = routineFolderTitle(title)
  const problem = useFormProblem('error' in checked ? checked.error : null)
  async function submit() {
    if (saving || !problem.check() || 'error' in checked) return
    try { await create.mutateAsync(checked.title) } catch { return }
    onClose()
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={() => { void submit() }}
      title="New folder"
      size="xs"
      dismissible={!saving}
      footer={
        <FormFooter onCancel={close} busy={saving} problem={problem.shown}>
          <Button variant="primary" onClick={submit} loading={saving}>Add</Button>
        </FormFooter>
      }
    >
      <label htmlFor="new-folder-title" className="field-label">Folder name</label>
      <input id="new-folder-title" type="text" value={title} maxLength={HEVY_TITLE_MAX} autoFocus data-autofocus aria-invalid={!!problem.shown}
        onChange={e => setTitle(e.target.value)} placeholder="e.g. Push Pull Legs" className="input w-full" />
    </ModalShell>
  )
}
