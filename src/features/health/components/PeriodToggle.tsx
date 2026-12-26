import { SegmentedControl } from '../../../shared/ui'
import { periodWord } from '../../../shared/utils/periodWord'

import type { Period } from './period'

export type { Period } from './period'

// Rolling windows ending on the selected day, labelled as such (T42). The
// one-day option reads "Today" while the selected day is today.
export function PeriodToggle({ value, onChange, dayLabel = 'Day' }: { value: Period; onChange: (p: Period) => void; dayLabel?: string }) {
  return (
    <SegmentedControl<Period>
      size="sm"
      value={value}
      onChange={onChange}
      options={[
        { value: 'day',     label: dayLabel  },
        { value: 'week',    label: periodWord(7)   },
        { value: 'month',   label: periodWord(30)  },
        { value: 'quarter', label: periodWord(90)  },
        { value: 'year',    label: periodWord(365) },
      ]}
    />
  )
}
