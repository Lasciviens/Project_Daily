import { DragReorderList } from '../../../shared/ui/dragReorder/DragReorderList'
import { moveItem } from '../../../shared/ui/dragReorder/dragReorderModel'
import { Skeleton } from '../../../shared/ui'
import { goalName } from '../goalRules'
import { useSaveGoalsOrder } from '../hooks/useGoals'
import type { Goal } from '../types'
import { GoalCard } from './GoalCard'

/** As many cards of 17rem and up as fit; one under another on a phone. */
const GRID = 'grid grid-cols-1 gap-3 sm:gap-4 @[36rem]/page:grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]'

/** A year's goals in the owner's order: a drag, or Move up / Move down in ⋯, is one save. */
export function GoalList({ goals, year, today }: { goals: Goal[]; year: number; today: string }) {
  const order = useSaveGoalsOrder(year)
  return (
    <>
      <DragReorderList ids={goals.map(g => g.id)} layout="grid" onMove={(from, to) => order.save(moveItem(goals, from, to))} label={`Goals for ${year}`}
        nameOf={id => { const g = goals.find(x => x.id === id); return g ? goalName(g) : 'The goal' }} className={GRID}>
        {goals.map(g => <GoalCard key={g.id} goal={g} today={today} />)}
      </DragReorderList>
      {order.saving && <span className="sr-only" aria-live="polite">Saving the order…</span>}
    </>
  )
}

/** The cards' own geometry while the year is read. */
export function GoalListSkeleton({ count }: { count: number }) {
  return <div className={GRID}>{Array.from({ length: count }).map((_, i) => <Skeleton key={i} rounded="rounded-card" className="h-[6.375rem]" />)}</div>
}
