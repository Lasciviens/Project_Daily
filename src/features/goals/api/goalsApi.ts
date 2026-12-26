import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import { isGoalKind } from '../goalRules'
import type { Goal, GoalInput, GoalPatch } from '../types'

// goals and goals_progress (migration 255). The website can meet a database without them (a failed deploy): a read is
// then a year without goals, a write says which migration is missing. Remove once 255 has been live a while.

const NOT_MIGRATED = 'Goals can’t be saved yet — migration 255 (goals) has not been applied.'
const isMissing = (e: { code?: string } | null | undefined) => ['42P01', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(e?.code ?? '')
const orMissing = (e: { code?: string }) => (isMissing(e) ? new Error(NOT_MIGRATED) : e)

/** A year's goals in the owner's order, each with its figure: one read. */
export async function fetchGoals(year: number): Promise<Goal[]> {
  const { data, error } = await supabase.rpc('goals_progress', { p_year: year }, { get: true })
  if (error) {
    if (isMissing(error)) return []
    throw error
  }
  return ((data ?? []) as Goal[]).filter(g => isGoalKind(g.kind))
}

/** Adds goals in one save; their ids come back. */
export async function createGoals(rows: readonly GoalInput[]): Promise<string[]> {
  if (rows.length === 0) return []
  const user = await requireUser()
  const { data, error } = await supabase.from('goals').insert(rows.map(r => ({ ...r, user_id: user.id }))).select('id')
  if (error?.code === '23505') throw new Error('That year already has this goal')
  if (error) throw orMissing(error)
  return (data ?? []).map(r => String(r.id))
}

export async function updateGoal(id: string, patch: GoalPatch): Promise<void> {
  const user = await requireUser()
  const { data, error } = await supabase.from('goals').update(patch).eq('id', id).eq('user_id', user.id).select('id')
  if (error) throw orMissing(error)
  if (!data?.length) throw new Error('This goal no longer exists')
}

/** One more or one less of an own goal, counted by the database from what it holds now. */
export async function countGoal(id: string, by: 1 | -1): Promise<void> {
  const { data, error } = await supabase.rpc('goal_count', { p_goal: id, p_by: by })
  if (error) throw orMissing(error)
  if (data == null) throw new Error('This goal no longer exists')
}

export async function saveGoalsOrder(ids: readonly string[]): Promise<void> {
  const { error } = await supabase.rpc('goals_save_order', { p_ids: ids })
  if (error) throw orMissing(error)
}
