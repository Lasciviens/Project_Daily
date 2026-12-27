import { EntityModalPending, useFirstLoaded } from '../../../shared/modals'
import type { EntityModalProps } from '../../../shared/modals/types'
import { useYearGoals } from '../hooks/useGoals'
import { GoalSheet } from '../components/GoalSheet'

/** `goal`: a goal by id, or a new one of a year (the year's list says which kinds are left). */
export function GoalEntityModal({ request, onClose }: EntityModalProps<'goal'>) {
  const query = useYearGoals(request.year)
  const goals = useFirstLoaded(query.data, query)
  const goal = goals?.find(g => g.id === request.id)
  // A loaded list without this goal reads as "no longer exists".
  if (!goals || (request.id && !goal)) return <EntityModalPending query={query} what="goal" size="sm" onClose={onClose} />
  return <GoalSheet year={request.year} goals={goals} goal={goal} onClose={onClose} />
}
