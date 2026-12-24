import { useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { fetchMergeCopies, fetchMergeJournal, mergeGames, undoGameMerge, type MergeResult } from '../api/gameMerge'
import { runSummary, undoSummary, type MergeOutcome, type UndoOutcome } from '../test-game/tgMergeUndo'

// Every merge of two game copies — the Compare & merge popup's and the Duplicates list's "Merge all" — goes through
// these hooks, and every one can be undone (owner, 24.12.2026: "Undone yes"; migration 246).

const refresh = (qc: QueryClient) => {
  void qc.invalidateQueries({ queryKey: qk.games.all })
  void qc.invalidateQueries({ queryKey: qk.games.merges })
}

/** The copies of a merge, whole (never list rows: the library list leaves the long texts out). */
export function useMergeCopies(ids: readonly string[], enabled = true) {
  const sorted = [...ids].sort()
  return useQuery({ queryKey: qk.games.mergeCopies(sorted), queryFn: () => fetchMergeCopies(sorted), staleTime: STALE.short, enabled: enabled && sorted.length > 0 })
}

/** The merges that can still be undone, newest first. */
export function useMergeJournal(enabled = true) {
  return useQuery({ queryKey: qk.games.merges, queryFn: fetchMergeJournal, staleTime: STALE.short, enabled })
}

export interface UndoTarget { journalId: string; title: string }

/** Undo one merge or a whole run (newest first). A refusal is said with its reason; nothing newer is overwritten. */
export function useUndoGameMerges() {
  const qc = useQueryClient()
  return useMutationWithFeedback<UndoOutcome[], UndoTarget[]>({
    action: 'undo_game_merge',
    loadingMessage: targets => (targets.length > 1 ? `Undoing ${targets.length} merges…` : 'Undoing the merge…'),
    silent: 'says what came back and what was refused, with the reason',
    mutationFn: async targets => {
      const out: UndoOutcome[] = []
      // One at a time, in the order given: a later merge of the same game has to go back first.
      for (const t of targets) {
        try { out.push({ title: t.title, answer: await undoGameMerge(t.journalId) }) }
        catch (e) { out.push({ title: t.title, answer: { status: 'failed', error: e instanceof Error ? e.message : String(e) } }) }
      }
      return out
    },
    onSuccess: outcomes => {
      const said = undoSummary(outcomes)
      if (said.ok) toast.success(said.text); else toast.warning(said.text, 12000)
      refresh(qc)
    },
  })
}

/** Merge `dropId` into `keepId` (the owner's choice, after the preview); refreshes the whole library. */
export function useMergeGames() {
  const qc = useQueryClient()
  const undo = useUndoGameMerges()
  return useMutationWithFeedback<MergeResult, { keepId: string; dropId: string; dropTitle: string }>({
    action: 'merge_games',
    loadingMessage: 'Merging…',
    silent: 'says "Games merged" with its Undo',
    mutationFn: ({ keepId, dropId }) => mergeGames(keepId, dropId),
    onSuccess: (result, v) => {
      const journalId = result.journal_id
      // Before migration 246 a merge has no journal row: it is said without Undo.
      if (journalId) toast.undo('Games merged', () => undo.mutate([{ journalId, title: v.dropTitle }]))
      else toast.success('Games merged ✓')
      refresh(qc)
    },
  })
}

export interface MergePair { keepId: string; dropId: string; title: string }
/** `finishedAt`: when the last merge answered (ms), so the list can tell a journal read made after the run. */
export interface MergeRun { runId: string; outcomes: MergeOutcome[]; finishedAt: number }

/** How far a running "Merge all" is. */
export interface MergeProgress { done: number; total: number }
const MERGE_ALL_KEY = ['games', 'merge-all'] as const

/**
 * "Merge all": the pairs one after another under one run id, with progress. A pair that fails is named in the
 * result and the others still run; the run's Undo (and each merge's own) stays in the list afterwards.
 *
 * The run belongs to the app, not to the list that started it: whether one is running, how far it is and what the
 * last one did are read from the mutation cache and the query cache, so leaving the Duplicates tab and coming back
 * shows the same run and the button cannot start a second one over it.
 */
export function useMergeAllGames() {
  const qc = useQueryClient()
  const undo = useUndoGameMerges()
  const setProgress = (p: MergeProgress | null) => { qc.setQueryData<MergeProgress | null>(qk.games.mergeRun, p) }
  const run = useMutationWithFeedback<MergeRun, MergePair[]>({
    mutationKey: MERGE_ALL_KEY,
    action: 'merge_games_all',
    silent: 'the Duplicates list shows the progress and the result; the toast carries the run\'s Undo',
    mutationFn: async pairs => {
      const runId = crypto.randomUUID()
      const outcomes: MergeOutcome[] = []
      setProgress({ done: 0, total: pairs.length })
      for (const [i, pair] of pairs.entries()) {
        try {
          const r = await mergeGames(pair.keepId, pair.dropId, runId)
          outcomes.push({ title: pair.title, journalId: r.journal_id })
        } catch (e) {
          outcomes.push({ title: pair.title, error: e instanceof Error ? e.message : String(e) })
        }
        setProgress({ done: i + 1, total: pairs.length })
      }
      return { runId, outcomes, finishedAt: Date.now() }
    },
    onSuccess: ({ outcomes }) => {
      const said = runSummary(outcomes)
      // Newest first: a group of three is undone in the reverse of the order it was merged.
      const targets = outcomes.flatMap(o => (o.journalId ? [{ journalId: o.journalId, title: o.title }] : [])).reverse()
      if (targets.length > 0 && said.ok) toast.undo(said.text, () => undo.mutate(targets), 10000)
      else if (said.ok) toast.success(said.text)
      else toast.warning(said.text, 12000)
      refresh(qc)
    },
    onSettled: () => setProgress(null),
  })
  // Every run of this session, oldest first, whichever component started it.
  const runs = useMutationState<{ status: string; data: MergeRun | undefined }>({
    filters: { mutationKey: MERGE_ALL_KEY },
    select: m => ({ status: m.state.status, data: m.state.data as MergeRun | undefined }),
  })
  const busy = runs.some(r => r.status === 'pending')
  const progress = useQuery<MergeProgress | null>({ queryKey: qk.games.mergeRun, queryFn: () => null, enabled: false, staleTime: Infinity, gcTime: Infinity }).data ?? null
  const last = [...runs].reverse().find(r => r.status === 'success')?.data ?? null
  return { start: (pairs: MergePair[]) => { if (!busy) run.mutate(pairs) }, busy, progress: busy ? progress : null, last }
}
