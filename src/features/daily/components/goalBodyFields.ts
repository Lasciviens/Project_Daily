import type { BodyTargetField } from '../../health/goal/goalSettings'

/** The goal editor's three body targets, in order. */
export const BODY_FIELDS: { key: BodyTargetField; label: string }[] = [
  { key: 'goalWeightKg', label: 'Weight' },
  { key: 'goalBodyFatPct', label: 'Body fat' },
  { key: 'goalMuscleMassKg', label: 'Muscle' },
]
