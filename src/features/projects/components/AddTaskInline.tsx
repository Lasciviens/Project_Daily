import { useState } from 'react'
import { AddLine } from '../../../shared/components/AddLine'
import { useCreateProjectTask } from '../hooks/useProjects'
import type { ProjectArea } from '../types'

/** "Add a task" under a phase: Enter or + adds it; the box stays for the next one. */
export function AddTaskInline({ projectId, phaseId, area, nextOrder, autoFocus }: {
  projectId: string; phaseId: string | null; area: ProjectArea; nextOrder: number; autoFocus?: boolean
}) {
  const create = useCreateProjectTask()
  const [title, setTitle] = useState('')

  async function add() {
    const t = title.trim()
    try {
      await create.mutateAsync({ input: { project_id: projectId, project_phase_id: phaseId, title: t, domain: area }, sortOrder: nextOrder })
      setTitle('')
    } catch { /* the hook said what failed */ }
  }

  return (
    <AddLine value={title} onChange={setTitle} onAdd={() => { void add() }} busy={create.isPending} label="Add a task" placeholder="Add a task"
      addLabel="Add task" name="project-task" autoFocus={autoFocus} maxLength={300} className="px-1.5 pt-1" />
  )
}
