import type { GoalKind } from './goalRules'

/** One goal of a year with what the data says of it (`goals_progress`, migration 255). */
export interface Goal {
  id: string
  year: number
  kind: GoalKind
  /** An own goal's name; null for the others. */
  title: string | null
  /** In the kind's unit. A weight goal's is Health's goal weight: null while none is set there. */
  target: number | null
  /** An own goal's count, tapped up by hand. */
  tally: number
  sort_order: number
  created_at: string
  /** Where it stands: a count, hours, km, an average, the latest weight; null when there is nothing to say yet. */
  value: number | null
  /** An average: how many days or nights it is the mean of. */
  days: number | null
  /** A weight's first weigh-in of the year, and the days of the first and the latest. */
  start_value: number | null
  start_day: string | null
  latest_day: string | null
}

/** What the owner writes of one. */
export interface GoalInput {
  year: number
  kind: GoalKind
  target: number | null
  title: string | null
  sort_order: number
}
export type GoalPatch = Partial<Pick<Goal, 'target' | 'title' | 'tally'>>
