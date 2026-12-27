import { startOfWeek, addDays, addWeeks, getISOWeek, parseISO } from 'date-fns'
import { CardHeader } from '../../../shared/ui'
import { DayStrip } from '../../../shared/components/DayStrip'
import { HeadingLink } from '../../../shared/components/HeadingLink'
import { usePrefetchWeek } from '../hooks/usePrefetchWeek'
import { DayAgenda } from '../../daily/components/DayAgenda'
import { QuickAddLine } from '../../items/components/QuickAddLine'
import { holidayShort } from '../../shop/norwayHolidays'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { useTodayStr } from '../../../shared/hooks/useToday'

/** The week of the picked day, with ‹ › to step weeks (back on this week: today). A day is picked in place: the card
 *  below shows it; only "Personal ›" leaves Home. */
function WeekHeader({ day, onDay }: { day: string; onDay: (day: string) => void }) {
  const phone = useBreakpoint() === 'phone'
  const today = useTodayStr()
  const thisMonday = startOfWeek(parseISO(today), { weekStartsOn: 1 })
  const monday = startOfWeek(parseISO(day), { weekStartsOn: 1 })
  // The shown week is read ahead, so a picked day shows at once.
  usePrefetchWeek(formatLocalDate(monday))
  function changeWeek(delta: number) {
    const next = addWeeks(monday, delta)
    onDay(formatLocalDate(next) === formatLocalDate(thisMonday) ? today : formatLocalDate(next))
  }
  return (
    <div className="px-4 pt-3 sm:px-5">
      <CardHeader
        title={`Week ${getISOWeek(monday)}`}
        action={<HeadingLink to={day === today ? '/daily' : `/daily?date=${day}`} tip="Open this day on Personal">Personal</HeadingLink>}
        className={phone ? '!-mb-1.5 -mt-2' : '-mt-2 mb-1'}
      />
      <DayStrip days={Array.from({ length: 7 }, (_, i) => addDays(monday, i))} chosen={day} onPick={onDay} onWeek={changeWeek} faded={d => d < today} holiday={holidayShort} />
    </div>
  )
}

/**
 * Home's day, ONE card (owner, 31.10.2026, option 1): the week strip, then the picked day as ONE list — Daily's own
 * (a task with its slot, a repeat's day and a training session are each one row with their tick, daily/dayItems.ts) —
 * then the quick add, the card's one Add. Home used to show the day twice: a week card with "Next up" and "Later
 * today", and a separate tasks card. On a phone today opens folded to what matters now (owner, 26.12.2026: "B both").
 */
export function HomeDayCard({ day, onDay }: { day: string; onDay: (day: string) => void }) {
  const phone = useBreakpoint() === 'phone'
  const today = useTodayStr()
  return (
    <div className="card flex h-full flex-col">
      <WeekHeader day={day} onDay={onDay} />
      <DayAgenda date={parseISO(day)} bare addButton={false} folded={phone} datesSaid={day === today} />
      <div className="mt-auto">
        <QuickAddLine domain="personal" day={day} label="New item" placeholder={day === today ? 'Add for today — e.g. Gym 17:30' : 'Add for this day — e.g. Gym 17:30'}
          className="border-t border-line px-4 pb-4 pt-3 sm:px-5 sm:pb-5" />
      </div>
    </div>
  )
}
