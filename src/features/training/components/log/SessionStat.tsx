import type { ReactNode } from 'react'
import { StatTile } from '../../../../shared/ui'

/** One number of the session detail. Shown as given (no count-up in a detail that only reads back). */
export function SessionStat({ label, value, unit, sub }: { label: ReactNode; value: ReactNode; unit?: string; sub?: ReactNode }) {
  return <StatTile inset label={label} value={<>{value}</>} unit={unit} hint={sub} />
}
