import type { ReactNode } from 'react'
import { StatTile } from '../../../../shared/ui'

/** One figure in the workout detail. Shown as given (no count-up in a detail that only reads back). */
export function WorkoutStat({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return <StatTile inset label={label} value={<>{value}</>} hint={sub} />
}
