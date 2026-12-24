import { SegmentedControl } from '../../../shared/ui'
import type { MediaType } from '../types'

interface Props {
  value: MediaType
  onChange: (t: MediaType) => void
  /** While searching: how many of each type were found ("312", "…", "!"). */
  counts?: Partial<Record<MediaType, string>>
  /** `segment`: one control as wide as its words, in the library's bar of fields. */
  look?: 'pills' | 'segment'
}
const NAME: Record<MediaType, string> = { movie: 'Movies', tv: 'TV' }

/**
 * Movies | TV — the one type switch on the overview (Discover, your library,
 * search results) and the Library view. Lists and Stats cover both types, so
 * they have none.
 */
export function MediaTypePills({ value, onChange, counts, look = 'pills' }: Props) {
  if (look === 'segment') {
    return <SegmentedControl<MediaType> label="Type" fit value={value} onChange={onChange} options={[{ value: 'movie', label: NAME.movie }, { value: 'tv', label: NAME.tv }]} />
  }
  return (
    <div role="group" aria-label="Type" className="flex shrink-0 gap-1.5">
      {(['movie', 'tv'] as const).map(t => (
        <button key={t} type="button" aria-pressed={value === t} onClick={() => onChange(t)}
          className="pill-tab press-feedback shrink-0 gap-1.5 tabular-nums">
          {NAME[t]}
          {counts?.[t] && <span className={value === t ? '' : 'text-fg-muted'}>{counts[t]}</span>}
        </button>
      ))}
    </div>
  )
}
