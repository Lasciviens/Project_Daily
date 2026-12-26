import { useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useOrderSave } from '../../../shared/hooks/useOrderSave'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { mapRowsInCache, putRowsInCache } from '../../../shared/query/cachePatch'
import { BLOCK_EVENT_RESET } from '../../calendar/areas/restoreResets'
import { drainICloudSoon } from '../../calendar/areas/appleAreas'
import { rowsOf } from '../../../shared/utils/deletedRows'
import { TASK_GOOGLE_RESET, syncGoogleTasksSoon } from '../../todo/hooks/useTodos'
import type { Task } from '../../todo/types'
import { qk, STALE } from '../../../shared/query'
import {
  fetchProjects, createProject, updateProject,
  fetchAllPhases, createPhase, updatePhase,
  fetchProjectTasks, createProjectTask, moveProjectTask,
  fetchBlocks, createBlock, updateBlock,
  fetchEntries, fetchOpenQuestions, createEntry, updateEntry,
} from '../api/projectsApi'
import { STATUS_LABEL, applyMovePlan, type MovePlan } from '../projectModel'
import type {
  BlockPatch, EntryFields, NewBlockInput, NewPhaseInput, NewProjectInput, NewProjectTaskInput, PhasePatch,
  ProjectBlock, ProjectEntry, ProjectPatch, ProjectPhase,
} from '../types'

/** Adds a new row to a cached list (if that list is loaded) so it shows before the re-read. */
function appendToList<T extends { id: string }>(qc: QueryClient, key: QueryKey, row: T) {
  qc.setQueryData<T[]>(key, list => (list && !list.some(r => r.id === row.id) ? [...list, row] : list))
}

/** A write's stored row into its list — not while another of the same action is on its way: that one's answer is on
 *  screen already, and this row was read before it. */
function putStored<T extends { id: string }>(qc: QueryClient, action: string, key: QueryKey, row: T) {
  if (qc.isMutating({ mutationKey: [action] }) <= 1) putRowsInCache(qc, key, [row])
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export function useProjects() {
  return useQuery({ queryKey: qk.projects.list(), queryFn: fetchProjects, staleTime: STALE.short })
}

export function useAllPhases() {
  return useQuery({ queryKey: qk.projects.phases(), queryFn: fetchAllPhases, staleTime: STALE.short })
}

/** Every project's tasks — real tasks, so every task action (tick, edit, delete) refreshes them. */
export function useProjectTasks() {
  return useQuery({ queryKey: qk.tasks.projects(), queryFn: fetchProjectTasks, staleTime: STALE.short })
}

export function useBlocks(projectId: string | null) {
  return useQuery({
    queryKey: qk.projects.blocks(projectId ?? ''),
    queryFn: () => fetchBlocks(projectId!),
    enabled: !!projectId,
    staleTime: STALE.short,
  })
}

export function useEntries(projectId: string | null) {
  return useQuery({
    queryKey: qk.projects.entries(projectId ?? ''),
    queryFn: () => fetchEntries(projectId!),
    enabled: !!projectId,
    staleTime: STALE.short,
  })
}

export function useOpenQuestions() {
  return useQuery({ queryKey: qk.projects.openQuestions(), queryFn: fetchOpenQuestions, staleTime: STALE.short })
}

// ─── Projects ────────────────────────────────────────────────────────────────

/** The popup opens the new project's page next, so the lists are read again before it resolves. */
export function useCreateProject() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'create_project',
    successMessage: p => `${p.name} added`,
    mutationFn: (input: NewProjectInput) => createProject(input),
    onSuccess: p => appendToList(qc, qk.projects.list(), p),
    invalidates: [qk.projects.all],
    refresh: 'wait',
  })
}

/** `report: false` when the caller reports the save itself. */
export function useUpdateProject({ report = true }: { report?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'update_project',
    successMessage: (p, { patch }) => {
      if (!report) return undefined
      if (patch.status && Object.keys(patch).length === 1) return `${p.name}: ${STATUS_LABEL[patch.status]}`
      if (patch.status) return `Project saved · ${STATUS_LABEL[patch.status]}`
      if ('status_line' in patch && Object.keys(patch).length === 1) return patch.status_line ? 'Status updated' : 'Status cleared'
      return 'Project saved'
    },
    mutationFn: ({ id, patch }: { id: string; patch: ProjectPatch }) => updateProject(id, patch),
    onSuccess: p => putRowsInCache(qc, qk.projects.list(), [p]),
    // A move to Work or Personal moves the project's tasks too (162's trigger).
    invalidates: (_p, { patch }) => (patch.area ? [qk.projects.all, 'taskGraph'] : [qk.projects.all]),
  })
}

/** Deletes a project with its phases, tasks, blocks and entries — Undo puts all of it back (162's keys).
 *  Its tasks go the way a deleted task goes (useDeleteTask): their slots' Apple Calendar events and Google
 *  Tasks copies are removed, and Undo makes them again. */
export function useDeleteProject() {
  return useRowsDelete({
    table: 'projects', action: 'delete_project', invalidates: [qk.projects.all, 'taskGraph'], cache: qk.projects.all,
    afterDelete: snapshot => {
      for (const t of rowsOf<Task>(snapshot, 'tasks')) syncGoogleTasksSoon({ taskId: t.id })
      drainICloudSoon()
    },
    overrides: () => ({ ...TASK_GOOGLE_RESET, ...BLOCK_EVENT_RESET }),
    afterRestore: async snapshot => {
      for (const t of rowsOf<Task>(snapshot, 'tasks')) if (t.google_sync_enabled) syncGoogleTasksSoon({ taskId: t.id })
      drainICloudSoon()
    },
  })
}

// ─── Phases ──────────────────────────────────────────────────────────────────

export function useCreatePhase() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'create_phase',
    successMessage: p => `${p.name} added`,
    mutationFn: ({ input, sortOrder }: { input: NewPhaseInput; sortOrder: number }) => createPhase(input, sortOrder),
    onSuccess: p => appendToList(qc, qk.projects.phases(), p),
    invalidates: [qk.projects.phases()],
  })
}

/** `report: false` when the caller reports the save itself (a move reports "moved"). */
export function useUpdatePhase({ report = true }: { report?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'update_phase',
    successMessage: (p, { patch }) => {
      if (!report) return undefined
      if (!patch.status) return 'Phase saved'
      const word = patch.status === 'done' ? 'done' : patch.status === 'in_progress' ? 'in progress' : 'not started'
      return Object.keys(patch).length === 1 ? `${p.name} ${word}` : `Phase saved · ${word}`
    },
    mutationFn: ({ id, patch }: { id: string; patch: PhasePatch }) => updatePhase(id, patch),
    // Done / Reopen shows on the tap (when it was done is the database's to say); the rest of a phase with its save.
    instant: { root: qk.projects.phases(), patch: (qc, { id, patch: { status } }) => {
      if (status) mapRowsInCache<ProjectPhase>(qc, qk.projects.phases(), new Set([id]), p => ({ ...p, status }))
    } },
    onSuccess: p => putStored(qc, 'update_phase', qk.projects.phases(), p),
    invalidates: [qk.projects.phases()],
  })
}

/** Moves a phase (a drag, ↑ ↓; projectModel.reorderPlan): shown at once, moves during a save wait (the shared useOrderSave). */
export function useMovePhase() {
  return useOrderSave<MovePlan<ProjectPhase>, ProjectPhase[]>({
    action: 'move_phase',
    successMessage: (_r, { moved }) => `${moved.name} moved`,
    queryKey: qk.projects.phases(),
    show: (rows, plan) => rows && applyMovePlan(rows, plan),
    send: ({ writes }) => Promise.all(writes.map(w => updatePhase(w.id, { sort_order: w.sort_order }))),
  })
}

/** Deletes a phase; its tasks stay in the project with no phase (162's SET NULL) and Undo puts them back in it. */
export function useDeletePhase() {
  return useRowsDelete({
    table: 'project_phases', action: 'delete_phase', invalidates: [qk.projects.phases(), 'taskGraph'], cache: qk.projects.all,
  })
}

// ─── A project's tasks ───────────────────────────────────────────────────────

export function useCreateProjectTask() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'create_project_task',
    successMessage: 'Task added',
    mutationFn: ({ input, sortOrder }: { input: NewProjectTaskInput; sortOrder: number }) => createProjectTask(input, sortOrder),
    onSuccess: t => appendToList(qc, qk.tasks.projects(), t),
    invalidates: ['taskGraph'],
  })
}

/** A task to another phase, with Undo: only its phase changes, so putting that back is exact. */
export function useMoveProjectTask() {
  const qc = useQueryClient()
  const back = useMutationWithFeedback({
    action: 'move_project_task_back',
    successMessage: 'Restored',
    mutationFn: ({ id, from }: { id: string; from: string | null }) => moveProjectTask(id, from),
    onSuccess: t => putRowsInCache(qc, qk.tasks.projects(), [t]),
    invalidates: ['taskGraph'],
  })
  return useMutationWithFeedback({
    action: 'move_project_task',
    silent: 'the toast with its Undo says it',
    /** `from`: the phase it was in, for Undo. */
    mutationFn: ({ id, phaseId }: { id: string; phaseId: string | null; phaseName: string | null; from: string | null }) => moveProjectTask(id, phaseId),
    onSuccess: (t, { phaseName, from }) => {
      putRowsInCache(qc, qk.tasks.projects(), [t])
      toast.undo(phaseName ? `${t.title} moved to ${phaseName}` : `${t.title} moved out of its phase`, () => back.mutate({ id: t.id, from }))
    },
    invalidates: ['taskGraph'],
  })
}

// ─── Blocks ──────────────────────────────────────────────────────────────────

export function useCreateBlock() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'create_block',
    successMessage: b => `${b.title} added`,
    mutationFn: ({ input, sortOrder }: { input: NewBlockInput; sortOrder: number }) => createBlock(input, sortOrder),
    onSuccess: b => appendToList(qc, qk.projects.blocks(b.project_id), b),
    invalidates: (b, { input }) => [qk.projects.blocks(b?.project_id ?? input.project_id)],
  })
}

export function useUpdateBlock({ report = true }: { report?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'update_block',
    successMessage: () => (report ? 'Block saved' : undefined),
    mutationFn: ({ id, patch }: { id: string; projectId: string; patch: BlockPatch }) => updateBlock(id, patch),
    onSuccess: b => putRowsInCache(qc, qk.projects.blocks(b.project_id), [b]),
    invalidates: (_b, { projectId }) => [qk.projects.blocks(projectId)],
  })
}

/** Moves a block of a project (a drag, ↑ ↓; projectModel.reorderPlan): shown at once, moves during a save wait (the shared useOrderSave). */
export function useMoveBlock(projectId: string) {
  return useOrderSave<MovePlan<ProjectBlock>, ProjectBlock[]>({
    action: 'move_block',
    successMessage: (_r, { moved }) => `${moved.title} moved`,
    queryKey: qk.projects.blocks(projectId),
    show: (rows, plan) => rows && applyMovePlan(rows, plan),
    send: ({ writes }) => Promise.all(writes.map(w => updateBlock(w.id, { sort_order: w.sort_order }))),
  })
}

/** Deletes a block with everything in it — Undo puts it all back. */
export function useDeleteBlock(projectId: string) {
  return useRowsDelete({
    table: 'project_blocks', action: 'delete_block',
    invalidates: [qk.projects.blocks(projectId), qk.projects.entries(projectId), qk.projects.openQuestions()],
    cache: qk.projects.all,
  })
}

// ─── Entries ─────────────────────────────────────────────────────────────────

/** `message` names what was added ("Log entry added", "Question added", "Row added"). */
export function useCreateEntry() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'create_entry',
    successMessage: (_e, { message }) => message,
    mutationFn: ({ block, fields }: { block: Pick<ProjectBlock, 'id' | 'project_id'>; fields: EntryFields; message: string }) => createEntry(block, fields),
    onSuccess: e => appendToList(qc, qk.projects.entries(e.project_id), e),
    invalidates: e => (e ? [qk.projects.entries(e.project_id), qk.projects.openQuestions()] : [qk.projects.all]),
  })
}

export function useUpdateEntry() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'update_entry',
    successMessage: (_e, { message }) => message,
    mutationFn: ({ id, fields }: { id: string; fields: EntryFields; message: string }) => updateEntry(id, fields),
    // A tick box shows on the tap, and the next one starts from it (`data` is written whole).
    instant: { root: qk.projects.all, patch: (qc, { id, fields: { data } }) => {
      if (data) mapRowsInCache<ProjectEntry>(qc, qk.projects.all, new Set([id]), e => ({ ...e, data }))
    } },
    onSuccess: e => putStored(qc, 'update_entry', qk.projects.entries(e.project_id), e),
    invalidates: e => (e ? [qk.projects.entries(e.project_id), qk.projects.openQuestions()] : [qk.projects.all]),
  })
}

export function useDeleteEntry(projectId: string) {
  return useRowsDelete({
    table: 'project_entries', action: 'delete_entry',
    invalidates: [qk.projects.entries(projectId), qk.projects.openQuestions()],
    cache: qk.projects.all,
  })
}
