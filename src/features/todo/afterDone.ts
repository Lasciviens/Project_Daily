// Repeat after done (migration 256): "every 4 weeks after done" — the task comes back that long after it was last done. The
// rule stands on the task; the database makes the next one when it is ticked, by whichever way in. Here: what the screens
// say of it. Pure — scripts/verify-after-done.cjs. The item screen's day math is afterDoneDay.ts: this file is in
// every page's first download.
import type { Task } from './types'

export type AfterDoneUnit = 'day' | 'week' | 'month'
export interface AfterDone { every: number; unit: AfterDoneUnit }

export const AFTER_DONE_MAX = 99

const isUnit = (v: unknown): v is AfterDoneUnit => v === 'day' || v === 'week' || v === 'month'

/** The rule as the database takes it, or null: anything else is dropped (a row, a kept tap, a list's answer). */
export function afterDoneOf(every: unknown, unit: unknown): AfterDone | null {
  return typeof every === 'number' && Number.isInteger(every) && every >= 1 && every <= AFTER_DONE_MAX && isUnit(unit) ? { every, unit } : null
}

type RuleRow = Pick<Task, 'after_done_every' | 'after_done_unit'>

/** The rule on a task's row, whatever kind of task it is. */
export const ruleOfTask = (t: RuleRow): AfterDone | null => afterDoneOf(t.after_done_every, t.after_done_unit)

/** The rule its tick follows (the database's after_done_returns): not a repeat's day, a training session or a project's task. */
export function comesBack(t: RuleRow & Pick<Task, 'source_type'> & Partial<Pick<Task, 'schedule_block_id' | 'project_id' | 'hevy_routine_id'>>): AfterDone | null {
  return t.schedule_block_id || t.project_id || t.hevy_routine_id || t.source_type === 'training_session' ? null : ruleOfTask(t)
}

/** The delete's question for an open one: its next one is made by its tick, so there will be none. */
export const WONT_COME_BACK = 'It won’t come back.'

/** "4 weeks", "1 day". */
export const afterDoneSpan = ({ every, unit }: AfterDone): string => `${every} ${unit}${every === 1 ? '' : 's'}`
/** "4 weeks after done", "1 day after done". */
export const afterDoneText = (rule: AfterDone): string => `${afterDoneSpan(rule)} after done`
