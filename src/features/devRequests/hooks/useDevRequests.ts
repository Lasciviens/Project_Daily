import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { NOT_THE_PAGE } from '../../../shared/query/readTrouble'
import {
  fetchDevRequests, createDevRequest, updateDevRequest, reorderDevRequests,
  setDevRequestsStatus, markDevRequestsPrompted,
} from '../api/devRequestsApi'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { applyReorder } from '../devRequestRules'
import { suggestionRefOf } from '../../ai/claude/suggestRules'
import { useMarkSuggestionsBuilt } from '../../ai/claude/hooks/useSuggestions'
import type { DevRequest, CreateDevRequestInput, DevRequestStatus } from '../types'

const QK = qk.devRequests.all

// When the last full read of the list STARTED. An edit draft touched before
// then whose request is missing from that read belongs to a deleted request;
// one touched later may be for a request created since (setQueryData — the
// optimistic reorder — refreshes dataUpdatedAt without reading anything, so
// that can't be used for this).
let listReadFrom = 0
export const devRequestsReadFrom = () => listReadFrom

/** `on`: false = not asked yet (the drawer stands ready, closed, on every page). */
export function useDevRequests({ on } = { on: true }) {
  return useQuery({
    queryKey: QK,
    enabled: on,
    meta: NOT_THE_PAGE,
    queryFn: async () => {
      const started = Date.now()
      const rows = await fetchDevRequests()
      listReadFrom = started
      return rows
    },
    staleTime: STALE.short,
  })
}

export function useCreateDevRequest() {
  return useMutationWithFeedback({
    action:         'create_dev_request',
    successMessage: 'Request added',
    mutationFn:     (input: CreateDevRequestInput) => createDevRequest(input),
    invalidates:    [QK],
    // The next request's place (topSortOrder) is read from this list.
    refresh:        'wait',
  })
}

/** The suggestions the given requests came from (their description carries our own "Suggestion ref" line). */
function useSuggestionsOf() {
  const qc = useQueryClient()
  return (ids: readonly string[]): string[] => {
    const list = qc.getQueryData<DevRequest[]>(QK) ?? []
    return [...new Set(list.filter(r => ids.includes(r.id)).map(r => suggestionRefOf(r.description)).filter((ref): ref is string => !!ref))]
  }
}

export function useUpdateDevRequest() {
  const built = useMarkSuggestionsBuilt()
  const suggestionsOf = useSuggestionsOf()
  return useMutationWithFeedback({
    action:     'update_dev_request',
    successMessage: (_r, { patch }) => (Object.keys(patch).length === 1 && patch.status
      ? (patch.status === 'done' ? 'Request done' : patch.status === 'dismissed' ? 'Request dismissed' : patch.status === 'in_progress' ? 'Request in progress' : 'Request reopened')
      : 'Request saved'),
    mutationFn: ({ id, patch }: { id: string; patch: Parameters<typeof updateDevRequest>[1] }) => updateDevRequest(id, patch),
    invalidates: [QK],
    // A request that came from a suggestion and is now done makes that suggestion built.
    onSuccess: (_r, { id, patch }) => { if (patch.status === 'done') { const refs = suggestionsOf([id]); if (refs.length) built.mutate(refs) } },
  })
}

/** One or several requests, with Undo (single and bulk deletes are the same call). */
export function useDeleteDevRequests() {
  return useRowsDelete({ table: 'dev_requests', action: 'delete_dev_requests', invalidates: [QK], cache: QK })
}

export function useSetDevRequestsStatus() {
  const built = useMarkSuggestionsBuilt()
  const suggestionsOf = useSuggestionsOf()
  return useMutationWithFeedback({
    action:      'set_dev_requests_status',
    successMessage: (_r, { ids, status }) => `${ids.length} request${ids.length === 1 ? '' : 's'} ${status === 'done' ? 'done' : status === 'dismissed' ? 'dismissed' : 'updated'}`,
    mutationFn:  ({ ids, status }: { ids: string[]; status: DevRequestStatus }) => setDevRequestsStatus(ids, status),
    invalidates: [QK],
    onSuccess:   (_r, { ids, status }) => { if (status === 'done') { const refs = suggestionsOf(ids); if (refs.length) built.mutate(refs) } },
  })
}

// Silent: a failure is still toasted and logged, but copying the prompt the
// user asked for never waits on or depends on this bookkeeping write.
export function useMarkDevRequestsPrompted() {
  return useMutationWithFeedback({
    action:      'mark_dev_requests_prompted',
    silent:      'bookkeeping behind Copy, which reports itself',
    mutationFn:  (ids: string[]) => markDevRequestsPrompted(ids),
    invalidates: [QK],
  })
}

/** `title`: the request that was dragged. */
interface OrderChange { changes: { id: string; sort_order: number }[]; title: string }

// Optimistic — reordering should feel instant; the mutation persists in the
// background and reconciles on settle. The changes cover the WHOLE list
// (planReorder): the old version replaced the cache with only the dragged,
// filtered rows, so done and filtered-out requests vanished until the refetch.
export function useReorderDevRequests() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action:     'reorder_dev_requests',
    successMessage: (_r, { title }) => `${title} moved`,
    mutationFn: ({ changes }: OrderChange) => reorderDevRequests(changes),
    onMutate:   async ({ changes }: OrderChange) => {
      await qc.cancelQueries({ queryKey: QK })
      const previous = qc.getQueryData<DevRequest[]>(QK)
      if (previous) qc.setQueryData(QK, applyReorder(previous, changes))
      return { previous }
    },
    onError: (_err, _changes, mutateResult) => {
      const ctx = mutateResult as { previous?: DevRequest[] } | undefined
      if (ctx?.previous) qc.setQueryData(QK, ctx.previous)
    },
    invalidates: [QK],
  })
}

// A point reviewed on a card (or on a saved request in the composer):
// written at once, and optimistic so the state flips on the tap.
export function useSetDevRequestDescription() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action:     'review_dev_request_point',
    silent:     'a tap on a point: the point itself flips at once',
    mutationFn: ({ id, description }: { id: string; description: string }) => updateDevRequest(id, { description }),
    onMutate:   async ({ id, description }: { id: string; description: string }) => {
      await qc.cancelQueries({ queryKey: QK })
      const previous = qc.getQueryData<DevRequest[]>(QK)
      if (previous) qc.setQueryData(QK, previous.map(r => (r.id === id ? { ...r, description } : r)))
      return { previous }
    },
    onError: (_err, _vars, mutateResult) => {
      const ctx = mutateResult as { previous?: DevRequest[] } | undefined
      if (ctx?.previous) qc.setQueryData(QK, ctx.previous)
    },
    invalidates: [QK],
  })
}
