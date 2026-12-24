import { SegmentedControl } from '../../../shared/ui'
import type { MediaType } from '../types'

const NAME: Record<MediaType, string> = { movie: 'Movies', tv: 'TV' }

/**
 * Movies | TV — the one type switch, beside the one search box: on the overview (Discover, the search's results) and in
 * the library. Lists and Stats cover both types, so they have none.
 */
export function MediaTypeSwitch({ value, onChange, counts }: {
  value: MediaType
  onChange: (t: MediaType) => void
  /** While searching: how many of each type were found ("312", "…", "!"). */
  counts?: Record<MediaType, string>
}) {
  return (
    <span className="shrink-0">
      <SegmentedControl<MediaType> label="Type" fit value={value} onChange={onChange} options={(['movie', 'tv'] as const).map(t => ({
        value: t, label: counts ? <>{NAME[t]}<span className="-ml-0.5 font-medium tabular-nums text-fg-muted">{counts[t]}</span></> : NAME[t],
      }))} />
    </span>
  )
}
