import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { ToDoItem } from '../../todo/components/ToDoItem'
import { wishPeriodLabel } from '../../wishes/wishRules'
import { FoldArrow, Skeleton, ToneDot, Truncate, cx } from '../../../shared/ui'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { PHONE_LIST } from '../../todo/phoneRow'
import type { Task } from '../../todo/types'
import type { WishItem } from '../../wishes/types'

// The two extras of Daily's day list, both moved here from the old Tasks pane
// (DayView) when the day became one list (15.10.2026).

// Resurfacing row for wishes whose reminder period is open RIGHT NOW — the one
// thing that keeps a July-written "go to the hytte this winter" from being
// invisible until the user goes looking for it in December.
//
// Why HERE and nowhere else: the day band stacks WeekStrip → the day list, so
// on a phone this row sits right under the day's header, while the glance
// board (TodaySummary) sits below the whole band and DayQuickRail only exists
// on wide pages (DAY_BOARD steps 3–4) — neither is a phone surface. Do not
// "tidy" this into either of them. It leads the Anytime part of the list.
//
// Deliberately quieter than the "N open" pill in the header: a wish is a
// nudge, the day's plan is the work.
// The reads are DayAgenda's (useOpenWishes, useTasksByWeek), started with the day's. The list never waits for them
// (THEME.md §5): while they load, each band keeps its room where it showed last time (the skeletons below).
export function OpenWishesRow({ wishes }: { wishes: readonly WishItem[] }) {
  const phone = useBreakpoint() === 'phone'
  if (wishes.length === 0) return null

  const labels = [...new Set(wishes.map(wishPeriodLabel).filter((l): l is string => !!l))]
  // Several periods can be open at once (a season plus a hand-picked range), so
  // name the first and admit to the rest instead of silently showing one.
  const lead = labels.length === 0 ? 'Open now'
    : labels.length === 1 ? labels[0]
    : `${labels[0]} +${labels.length - 1} more`

  return (
    <Link
      to="/wishes"
      className={cx('flex items-center gap-2 rounded-row border border-line bg-surface-2 px-3 text-body text-fg-2 transition-colors duration-150 hover:bg-surface-hover', phone ? 'min-h-9' : 'min-h-[44px]')}
    >
      <ToneDot tone="highlight" />
      <Truncate>{lead}</Truncate>
      <span className="text-fg-faint" aria-hidden>·</span>
      <span className={cx('shrink-0 tabular-nums', phone ? 'text-fg-2' : 'text-fg-muted')}>
        {wishes.length} {wishes.length === 1 ? 'thing' : 'things'}
      </span>
      <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-fg-faint" aria-hidden />
    </Link>
  )
}

/** The wishes row's room while the wishes load: its row, 44px or a phone's 36. */
export function OpenWishesRowSkeleton() {
  return <Skeleton rounded="rounded-row" className={useBreakpoint() === 'phone' ? 'h-9' : 'h-11'} />
}

/** The band's room while this week's tasks load: its rule and its folded header, as high as the header is. */
export function UndatedThisWeekSkeleton() {
  const phone = useBreakpoint() === 'phone'
  return (
    <div aria-hidden className="border-t border-line pt-1">
      <span className={cx('flex items-center', phone ? 'h-9' : 'h-11 px-1')}><Skeleton className="h-3 w-40" /></span>
    </div>
  )
}

/** Open tasks with no date read in this week (folded; from the old WeekWidget column) — DayAgenda picks them. */
export function UndatedThisWeek({ floating }: { floating: readonly Task[] }) {
  const phone = useBreakpoint() === 'phone'
  const [open, setOpen] = useState(false)
  if (floating.length === 0) return null
  return (
    <div className="border-t border-line pt-1">
      <button
        type="button"
        onClick={() => setOpen(s => !s)}
        aria-expanded={open}
        className={cx('flex w-full items-center justify-between rounded-row text-left', phone ? 'min-h-9' : 'min-h-[44px] px-1')}
      >
        <span className="flex items-center gap-2"><span className="section-label">This week — no date</span><span className="count-badge">{floating.length}</span></span>
        <FoldArrow open={open} />
      </button>
      {open && (
        <div className={phone ? PHONE_LIST : 'mt-1'}>
          {floating.slice(0, 6).map(t => <ToDoItem key={t.id} task={t} />)}
          {floating.length > 6 && <p className={cx('mt-1 text-meta text-fg-muted', phone ? 'px-3' : 'px-1')}>+{floating.length - 6} more</p>}
        </div>
      )}
    </div>
  )
}
