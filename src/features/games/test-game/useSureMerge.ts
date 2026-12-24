import { useMemo } from 'react'
import { useMergeAllGames, useMergeCopies, useMergeJournal, type MergePair } from '../hooks/useMergeGames'
import type { MergeCopy } from '../api/gameMerge'
import type { TgGame } from './testGameModel'
import { runSummary } from './tgMergeUndo'
import { useDupChoices } from './tgDupChoices'
import { planGroup, type GroupPlan, type SureGroup } from './tgSureDuplicates'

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

  const steps = groups.filter(g => !choices[g.key]?.out).flatMap(g => plans.get(g.key)?.steps ?? [])
  const pairs: MergePair[] = steps.map(s => ({ keepId: s.keepId, dropId: s.dropId, title: s.dropTitle }))
  // The run's result stays until one of its merges is undone: then the journal (read again after the run) no longer
  // has it, and "5 merged" would no longer be true.
  const finished = !run.busy ? run.last : null
  const journal = useMergeJournal(!!finished || read)
  const undoneSince = !!finished && !!journal.data && journal.dataUpdatedAt > finished.finishedAt
    && finished.outcomes.some(o => o.journalId && !journal.data.some(r => r.id === o.journalId))
  return {
    copies, byId, plans, choices, pairs,
    /** The merges that drop something of the owner's own, by the removed copy's title. */
    dropping: steps.filter(s => s.losses.some(l => l.own)).map(s => s.dropTitle),
    busy: run.busy, progress: run.progress, start: () => run.start(pairs),
    done: finished && !undoneSince ? runSummary(finished.outcomes) : null,
  }
}
export type SureMerge = ReturnType<typeof useSureMerge>
