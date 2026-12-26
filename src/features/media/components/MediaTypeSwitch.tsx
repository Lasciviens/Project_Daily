import { Film, Tv } from 'lucide-react'
import { SegmentedControl, cx } from '../../../shared/ui'
import { TYPE_NAME, TYPE_PICKS } from '../typePick'
import type { TypePick } from '../types'

const ICON = 'h-[18px] w-[18px] shrink-0'
/** Both in one: a small TV behind a film. The TV ends where the film begins, so neither runs through the other. */
const BOTH = (
  <span aria-hidden className="relative block h-[18px] w-[22px] shrink-0">
    <Tv className="absolute left-0 top-0 h-[15px] w-[15px] [clip-path:polygon(0_0,100%_0,100%_38%,46%_38%,46%_100%,0_100%)]" strokeWidth={2.4} />
    <Film className="absolute bottom-0 right-0 h-[13px] w-[13px]" strokeWidth={2.4} />
  </span>
)
/** Each in a box of one width, so the switch keeps its width whichever is chosen. */
const PICTURE: Record<TypePick, typeof BOTH> = {
  all: BOTH,
  tv: <span aria-hidden className="grid w-[22px] shrink-0 place-items-center"><Tv className={ICON} /></span>,
  movie: <span aria-hidden className="grid w-[22px] shrink-0 place-items-center"><Film className={ICON} /></span>,
}
const TIP: Record<TypePick, string> = { ...TYPE_NAME, all: `${TYPE_NAME.all} — shows and movies` }

/**
 * All | Shows | Movies — the one type switch, beside the one search box: on the overview (Discover, the search's results),
 * in the library, and on a person's page. Only the chosen one has its name and its count; the others are their icon, with
 * the name and the count as their tip (a long press on touch). Lists and Stats cover both types, so they have none.
 */
export function MediaTypeSwitch({ value, onChange, counts, tight }: {
  value: TypePick
  onChange: (t: TypePick) => void
  /** While searching: how many of each were found ("312", "…", "!"). */
  counts?: Record<TypePick, string>
  /** It shares its row with the search field: on a narrow card the count stands in the name's place, so the words typed there have room. */
  tight?: boolean
}) {
  return (
    // The pill in the accent, as in the owner's picture: the glass switch's own two colours, set for this one.
    <span className="shrink-0 [--seg-pill:var(--accent-50)] [--seg-rim:var(--accent-500)]">
      <SegmentedControl<TypePick> label="Type" fit value={value} onChange={onChange} options={TYPE_PICKS.map(t => ({
        value: t, tip: counts ? `${TIP[t]} · ${counts[t]}` : TIP[t],
        label: t !== value ? PICTURE[t] : (
          // As wide as the widest of the three: what stands beside the switch never moves with it (owner, 03.11.2026).
          <span className="grid justify-items-center text-accent-700">
            {TYPE_PICKS.map(k => (
              <span key={k} aria-hidden={k !== t} className={cx('col-start-1 row-start-1 flex items-center gap-1.5', k !== t && 'invisible')}>
                {PICTURE[k]}<span className={cx(tight && counts && 'hidden @[40rem]:inline')}>{TYPE_NAME[k]}</span>
                {counts && <span className="-ml-0.5 font-medium tabular-nums text-fg-2">{counts[k]}</span>}
              </span>
            ))}
          </span>
        ),
      }))} />
    </span>
  )
}
