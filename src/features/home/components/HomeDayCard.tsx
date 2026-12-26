import { useState } from 'react'
import { startOfWeek, addDays, addWeeks, getISOWeek, parseISO } from 'date-fns'
import { CardHeader } from '../../../shared/ui'
import { AddLine } from '../../../shared/components/AddLine'
import { DayStrip } from '../../../shared/components/DayStrip'
import { HeadingLink } from '../../../shared/components/HeadingLink'
import { usePrefetchWeek } from '../hooks/usePrefetchWeek'
import { DayAgenda } from '../../daily/components/DayAgenda'
import { useSaveItem } from '../../items/useItems'
import { parseQuickAdd } from '../../items/quickAdd'
import { itemFromQuickAdd } from '../../items/sheetRules'
import { useItemCalendarApp } from '../../calendar/areas/useItemCalendarApp'
import { ReadAsLine } from '../../items/components/ReadAsLine'
import { useCalendarStore } from '../../../app/store'
import { todayStr, formatLocalDate } from '../../../shared/utils/dateUtils'
import { LOOK, TIGHT } from '../../../shared/look'

/** The week of the picked day, with ‹ › to step weeks (back on this week: today). A day is picked in place: the card
 *  below shows it; only "Personal ›" leaves Home. */
function WeekHeader({ day, onDay }: { day: string; onDay: (day: string) => void }) {
  const today = todayStr()
  const thisMonday = startOfWeek(new Date(), { weekStartsOn: 1 })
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
        className={TIGHT ? '!-mb-1.5 -mt-2' : '-mt-2 mb-1'}
      />
      <DayStrip days={Array.from({ length: 7 }, (_, i) => addDays(monday, i))} chosen={day} onPick={onDay} onWeek={changeWeek} faded={d => d < today} />
    </div>
  )
}

/**
 * Quick add for the picked day: reads "Gym 17:30 1h every Mon Wed Fri" like the Add sheet's title (quickAdd.ts),
 * says what it read and saves through the one item save.
 */
function HomeQuickAdd({ day }: { day: string }) {
  // Quick add makes a Personal item (itemFromQuickAdd): the result line names that area's calendar.
  const calendarApp = useItemCalendarApp({ domain: 'personal' })
  const save = useSaveItem({ calendarApp })
  const googleConnected = !!useCalendarStore(s => s.accessToken)
  const [title, setTitle] = useState('')
  const [keepText, setKeepText] = useState(false)
  const parse = keepText ? null : parseQuickAdd(title, day)

  function add() {
    // With no Google connection here, a timed item in an area on Apple Calendar still goes there (03.11.2026).
    const input = itemFromQuickAdd(title, parse, day, googleConnected, calendarApp === 'apple')
    if (!input) return
    // The hook says the result (and any error); the new row appears via invalidation. The line empties once it is
    // saved; a refused one keeps its words, and so does one typed meanwhile.
    save.mutate(input, { onSuccess: () => { setTitle(now => (now === title ? '' : now)); setKeepText(false) } })
  }

  return (
    <AddLine
      value={title} onChange={t => { setTitle(t); if (!t.trim()) setKeepText(false) }} onAdd={add} busy={save.isPending} disabled={!(parse ? parse.title : title).trim()}
      label="New item" placeholder={day === todayStr() ? 'Add for today — e.g. Gym 17:30' : 'Add for this day — e.g. Gym 17:30'}
      className="border-t border-line px-4 pb-4 pt-3 sm:px-5 sm:pb-5"
    >
      {parse && <ReadAsLine parse={parse} start={day} onKeepText={() => setKeepText(true)} />}
    </AddLine>
  )
}

/**
 * Home's day, ONE card (owner, 31.10.2026, option 1): the week strip, then the picked day as ONE list — Daily's own
 * (a task with its slot, a repeat's day and a training session are each one row with their tick, daily/dayItems.ts) —
 * then the quick add, the card's one Add. Home used to show the day twice: a week card with "Next up" and "Later
 * today", and a separate tasks card.
 */
export function HomeDayCard({ day, onDay }: { day: string; onDay: (day: string) => void }) {
  return (
    <div className="card flex h-full flex-col">
      <WeekHeader day={day} onDay={onDay} />
      <DayAgenda date={parseISO(day)} bare addButton={false} folded={LOOK === 'b'} />
      <div className="mt-auto"><HomeQuickAdd day={day} /></div>
    </div>
  )
}
