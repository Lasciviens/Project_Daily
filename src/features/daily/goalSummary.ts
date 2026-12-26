// The one-line "Your goal" summary shown on Food, Daily and Health, so the
// same numbers read as ONE goal everywhere. Pure (scripts/verify-body-goal.cjs).

import { formatDate } from '../../shared/utils/dateFormat'
import { num } from '../../shared/utils/number'

const PHASE: Record<string, string> = { cut: 'Cut', maintain: 'Maintain', gain: 'Gain' }

export interface GoalSummaryInput {
  goal: string
  phaseStartDate: string | null
  calories: number
  protein: number
  goalWeightKg: number | null
  goalBodyFatPct: number | null
  goalMuscleMassKg: number | null
}

/** "01.09.2026". */
export function sinceLabel(date: string): string {
  return formatDate(date.slice(0, 10))
}

const n0 = (v: number) => num(Math.round(v))
const n1 = (v: number) => (Math.round(v * 10) / 10).toString()

/** ["Cut since 07.09.2026", "2,100 kcal", "165 g protein", "→ 72 kg · 16 % body fat"]. */
export function goalSummaryParts(t: GoalSummaryInput): string[] {
  const phase = PHASE[t.goal] ?? t.goal
  const body = [
    t.goalWeightKg != null ? `${n1(t.goalWeightKg)} kg` : null,
    t.goalBodyFatPct != null ? `${n1(t.goalBodyFatPct)}% body fat` : null,
    t.goalMuscleMassKg != null ? `${n1(t.goalMuscleMassKg)} kg muscle` : null,
  ].filter((x): x is string => x != null)
  return [
    t.phaseStartDate ? `${phase} since ${sinceLabel(t.phaseStartDate)}` : phase,
    `${n0(t.calories)} kcal`,
    `${n0(t.protein)} g protein`,
    ...(body.length ? [`→ ${body.join(' · ')}`] : []),
  ]
}
