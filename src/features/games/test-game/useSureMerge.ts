import { useMemo } from 'react'
import { useMergeAllGames, useMergeCopies, useMergeJournal } from '../hooks/useMergeGames'
import type { MergeCopy } from '../api/gameMerge'
import type { TgGame } from './testGameModel'
import { runSummary } from './tgMergeUndo'
import { useDupChoices } from './tgDupChoices'
import { mergeBatch, planGroup, type GroupPlan, type MergeStep, type SureGroup } from './tgSureDuplicates'

/**
 * "Merge all" for its two buttons (the Fix tab's Duplicates card and the Duplicates list): the copies read whole, the
 * plan of every group (which copy is kept, what is dropped — the owner's Keep and Take out applied), the pairs one press
 * would merge, and the run. `read`: the copies are read only when they are needed.
 */
export function useSureMerge(groups: SureGroup<TgGame>[], read: boolean) {
  const ids = useMemo(() => groups.flatMap(g => g.games.map(x => x.id)), [groups])
  const copies = useMergeCopies(ids, read)
  const run = useMergeAllGames()
  const choices = useDupChoices(s => s.choices)
  const byId = useMemo(() => new Map((copies.data ?? []).map(c => [c.id, c])), [copies.data])
  const plans = useMemo(() => new Map<string, GroupPlan | null>(groups.map(g => {
    const whole = g.games.map(x => byId.get(x.id)).filter((c): c is MergeCopy => !!c)
    return [g.key, whole.length === g.games.length ? planGroup(whole, choices[g.key]?.keep) : null] as const
  })), [groups, byId, choices])

  const press = (steps: readonly MergeStep[]): SurePress => { const b = mergeBatch(steps); return { ...b, start: () => run.start(b.pairs) } }
  // The run's result stays until one of its merges is undone: then the journal (read again after the run) no longer
  // has it, and "5 merged" would no longer be true.
  const finished = !run.busy ? run.last : null
  const journal = useMergeJournal(!!finished || read)
  const undoneSince = !!finished && !!journal.data && journal.dataUpdatedAt > finished.finishedAt
    && finished.outcomes.some(o => o.journalId && !journal.data.some(r => r.id === o.journalId))
  return {
    copies, byId, plans, choices,
    /** Merge all: every group the owner did not take out. */
    ...press(groups.filter(g => !choices[g.key]?.out).flatMap(g => plans.get(g.key)?.steps ?? [])),
    /** The same for one group alone (a row's own Merge): the same plan, question, run and Undo. */
    one: (key: string) => press(plans.get(key)?.steps ?? []),
    busy: run.busy, progress: run.progress,
    done: finished && !undoneSince ? runSummary(finished.outcomes) : null,
  }
}
export type SureMerge = ReturnType<typeof useSureMerge>
/** One press: what it merges, what that drops of the owner's own (by the removed copy's title), and the press itself. */
export interface SurePress extends ReturnType<typeof mergeBatch> { start: () => void }
