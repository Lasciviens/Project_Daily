import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { useOrderSave } from '../../../shared/hooks/useOrderSave'
import { qk, STALE } from '../../../shared/query'
import { putRowsInCache } from '../../../shared/query/cachePatch'
import { createQuickGuessItem, fetchQuickGuessItems, reorderQuickGuessItems, updateQuickGuessItem } from '../api/quickGuessApi'
import { describeGuess, suggestGuessOptions, type GuessOptionsBrief } from '../../ai/claude/recipeJobs'
import { useReportAiSave } from '../../ai/claude/hooks/useReportAiSave'
import { optionGroupsLine, takeLearnCall } from '../../ai/claude/learnCalls'
import {
  DEFAULT_GUESSES, guessOrderWrites, itemToPreset, matchKnownGuess, parseGuessOptions, readGuessEstimate, recentGuesses,
  type GuessEstimate, type GuessOptionGroup, type GuessPreset, type QuickGuessInput, type QuickGuessItem, type RecentGuess,
} from '../quickGuess'
import { useRecentFoods } from './useFoodLog'

const byOrder = (items: QuickGuessItem[] | null) => items && [...items].sort((a, b) => a.sort_order - b.sort_order)

/** The owner's presets in order (quick_guess_items, migration 152); null before 152. */
export function useQuickGuessItems() {
  return useQuery({ queryKey: qk.quickGuess.list(), queryFn: fetchQuickGuessItems, staleTime: STALE.default, select: byOrder })
}

/**
 * What the Quick guess card offers: the owner's presets, or the built-in ones
 * while migration 152 isn't applied (the table is missing).
 */
export function useQuickGuessPresets(): { presets: readonly GuessPreset[]; isLoading: boolean; isError: boolean; refetch: () => void } {
  const q = useQuickGuessItems()
  const presets = useMemo(() => (q.data === null ? DEFAULT_GUESSES : (q.data ?? []).map(itemToPreset)), [q.data])
  return { presets, isLoading: q.isLoading, isError: q.isError, refetch: () => { void q.refetch() } }
}

/** Your own recent guesses: past one-off lines from the 30-day recents, your presets left out (quickGuess.recentGuesses). */
export function useRecentGuesses(presets: readonly GuessPreset[], limit = 4): RecentGuess[] {
  const { data = [] } = useRecentFoods()
  return useMemo(() => recentGuesses(data, presets.map(p => p.title), limit), [data, presets, limit])
}

/** Adds a preset (no id) or saves one; the stored row goes straight into the list. */
export function useSaveQuickGuess() {
  const qc = useQueryClient()
  const learn = useReportAiSave()
  return useMutationWithFeedback({
    action: 'save_quick_guess',
    successMessage: (item: QuickGuessItem, v: { id?: string }) => (v.id ? `${item.name} saved` : `${item.name} added`),
    mutationFn: ({ id, input }: { id?: string; input: QuickGuessInput }) => (id ? updateQuickGuessItem(id, input) : createQuickGuessItem(input)),
    onSuccess: (item, v) => {
      // Suggested options kept or changed: the saved groups go with the call that suggested them (Developer → AI → Learned).
      const optionsCall = takeLearnCall('quick_guess_options')
      if (optionsCall) learn.mutate({ callId: optionsCall, saved: { groups: optionGroupsLine(v.input.options ?? []).slice(0, 2000) || null } })
      if (v.id) putRowsInCache(qc, qk.quickGuess.all, [item])
      else qc.setQueryData<QuickGuessItem[] | null>(qk.quickGuess.list(), old => (old ? [...old, item] : old))
    },
    invalidates: [qk.quickGuess.all],
  })
}

/**
 * The presets in a new order (a drag, ↑ ↓, Alt+↑/↓): shown at once; moves
 * during a save wait and only the newest order is sent (the shared useOrderSave).
 */
export function useMoveQuickGuess() {
  return useOrderSave<QuickGuessItem[], QuickGuessItem[]>({
    action: 'reorder_quick_guess',
    successMessage: 'Quick guess order saved',
    queryKey: qk.quickGuess.list(),
    show: (rows, order) => {
      const place = new Map(order.map((r, i) => [r.id, i]))
      return rows?.map(r => (place.has(r.id) ? { ...r, sort_order: place.get(r.id)! } : r))
    },
    send: order => reorderQuickGuessItems(guessOrderWrites(order)),
  })
}

/**
 * "Describe it": the AI's estimate of what was described, checked where it
 * enters. Review-first — it only fills the sheet; Log or Save is the
 * person's own tap.
 */
export function useDescribeGuess() {
  const { presets } = useQuickGuessPresets()
  const recents = useRecentGuesses(presets, 500)
  return useMutationWithFeedback<GuessEstimate, string>({
    action: 'describe_quick_guess',
    silent: 'the estimate fills the sheet, marked AI estimate (or "no AI used" when it came from your own entry), for review',
    mutationFn: async text => {
      // AI last: the owner's own preset or earlier diary line with this name answers without the model.
      const known = matchKnownGuess(text, presets, recents)
      if (known) return known
      const { result, callId } = await describeGuess(text)
      const estimate = readGuessEstimate(result)
      if (!estimate) throw new Error("The AI didn't send an estimate — try again")
      return callId ? { ...estimate, callId } : estimate
    },
  })
}

/**
 * "Suggest options" (Settings → Food): the AI drafts a preset's option
 * groups, checked like the database's own. They only fill the form; the
 * owner edits them and taps Save.
 */
export function useSuggestGuessOptions() {
  return useMutationWithFeedback<GuessOptionGroup[], GuessOptionsBrief>({
    action: 'suggest_quick_guess_options',
    silent: 'the suggestion fills the options form, marked AI suggestion, for review',
    mutationFn: async brief => {
      const raw = await suggestGuessOptions(brief)
      const groups = parseGuessOptions(typeof raw === 'object' && raw !== null ? (raw as { groups?: unknown }).groups : null)
      if (!groups.length) throw new Error('The AI suggested no options for this one — add them yourself')
      return groups
    },
  })
}

/** "Delete Beer?" → "Beer deleted · Undo" (the one delete flow, migration 144). */
export function useDeleteQuickGuess() {
  return useRowsDelete({ table: 'quick_guess_items', action: 'delete_quick_guess', invalidates: [qk.quickGuess.all], cache: qk.quickGuess.all })
}
