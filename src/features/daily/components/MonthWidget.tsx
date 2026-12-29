import { useState } from 'react'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { startOfMonth, endOfMonth, startOfWeek, endOfWeek, addDays, addMonths, subMonths, isSameMonth, isSameDay, parseISO } from 'date-fns'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { formatMonthYear, formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { useTasksByMonth } from '../../todo/hooks/useTodos'
import { DateNav } from '../../../shared/components/DateNav'
import { Button, Card, Checkbox, KeepRoom, TonePill, Truncate, cx, dayCircle } from '../../../shared/ui'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { useElementWidthRem } from '../../../shared/hooks/useElementWidth'
import { useRememberedCount } from '../../../shared/hooks/useLayoutMemory'
import { useCalendarTasks } from '../hooks/useCalendarTasks'
import { ImportFilterPicker } from '../../calendar/imports/ImportFilterPicker'
import { useMonthLines, useNeighbourMonths } from '../hooks/useMonthLines'
import {
  MONTH_KIND, MONTH_KINDS, dayAccessibleName, dayLines, dayMarks, landedKinds, lineFit, monthLineRoom, shownSlots, wrapName, type MonthKind, type MonthLine, type MonthSlotLine,
} from '../monthLines'
import { monthRoomKey } from '../dailyBoards'
import { holidayShort } from '../../shop/norwayHolidays'

interface Props {
  /** The kinds hidden on this device and the checkbox's toggle (useMonthKinds — kept by the page, so the picked
   *  day's What happened follows the same checkboxes). */
  hidden:         readonly MonthKind[]
  onToggle:       (kind: MonthKind) => void
  onDayClick?:    (date: Date) => void
  highlightDate?: Date
  /** Larger day numbers — used by the Month tab. */
  big?:           boolean
}

// Personal → Month (owner, 25.11.2026: "Bigger calendar. Text under dates
// about the insight. I want to see overview on my month. It should be well
// visible." + "some checkbox to hide or show categories"): under each date one
// short line per kind (monthLines.ts) — an emoji and a name (owner, 11.12.2026:
// "small emojis please and better naming") — where the grid is wide enough, the
// kinds' emoji marks on a phone (upright or sideways) or a narrow grid.
export function MonthWidget({ hidden, onToggle, onDayClick, highlightDate, big }: Props) {
  const [viewDate, setViewDate] = useState(() => highlightDate ?? new Date())
  const today = useTodayStr()

  // Structurally independent of the day view, but its position still follows
  // it: jump to the month containing highlightDate whenever it lands outside
  // the month currently on screen (adjust-during-render pattern — React's
  // recommended replacement for setState-in-effect).
  const highlightKey = highlightDate ? formatLocalDate(highlightDate).slice(0, 7) : null
  const [seenHighlightKey, setSeenHighlightKey] = useState(highlightKey)
  if (highlightKey !== seenHighlightKey) {
    setSeenHighlightKey(highlightKey)
    if (highlightDate) setViewDate(highlightDate)
  }

  const monthStart = startOfMonth(viewDate)
  const monthEnd   = endOfMonth(viewDate)
  const calStart   = startOfWeek(monthStart, { weekStartsOn: 1 })
  const calEnd     = endOfWeek(monthEnd,     { weekStartsOn: 1 })
  const fromStr    = formatLocalDate(monthStart)
  const toStr      = formatLocalDate(monthEnd)

  const tasksQ = useTasksByMonth(monthStart, monthEnd, { enabled: !hidden.includes('tasks') })
  const lines = useMonthLines(fromStr, toStr, hidden)
  const neighbour = (d: Date) => ({ from: formatLocalDate(startOfMonth(d)), to: formatLocalDate(endOfMonth(d)) })

  const days: Date[] = []
  let d = calStart
  while (d <= calEnd) {
    days.push(d)
    d = addDays(d, 1)
  }

  // The Tasks line counts only tasks with a time on the day (owner, 07.12.2026: "Every task without a time" stays
  // off the calendar — an anytime task is the Day plan's ANYTIME row only): open = timed tasks still to do there
  // plus the repeat days with a time still to do; done, missed (156: a repeat's day that passed unticked — its task,
  // or the day with no task) and cancelled on the task's timed day, whatever day it closed. An overdue task is today's ANYTIME
  // row, so it counts on no day (it was counted on its old day and again today). One rule with the week strip
  // (useCalendarTasks → monthLines.timedEntriesByDay). While Training is shown, training sessions and their repeats are
  // its line's, not Tasks' (each counts once).
  const trainingShown = !hidden.includes('training')
  const calendar = useCalendarTasks(fromStr, toStr, tasksQ.data, { withoutTraining: trainingShown, enabled: !hidden.includes('tasks') })

  const failed = [...(!hidden.includes('tasks') && (tasksQ.isError || calendar.failed) ? ['tasks' as const] : []), ...lines.failed]
  // Each kind's line shows as its reads land — under the kinds above it that have landed, never above them (a day's
  // lines are one order: landedKinds), so no line is pushed down by a later one.
  const landed = landedKinds({ tasks: (!!tasksQ.data || tasksQ.isError) && calendar.answered, ...lines.answered }, hidden)
  const allLanded = landed.length === MONTH_KINDS.length - hidden.length
  useNeighbourMonths(neighbour(subMonths(viewDate, 1)), neighbour(addMonths(viewDate, 1)), hidden, allLanded)

  // A failed read is never an answer (THEME §5): no task line, the header names it.
  const tasksLanded = landed.includes('tasks') && !failed.includes('tasks')
  const monthDays = days.filter(day => isSameMonth(day, viewDate)).map(day => formatLocalDate(day))
  const openCount = tasksLanded ? monthDays.reduce((n, day) => n + calendar.countsOn(day).open, 0) : 0

  // Lines where they fit (a grid of 34rem: a day about 4.6rem wide), never on a phone — sideways, its
  // lines made the month several screens tall. Measured before the first paint, so nothing jumps.
  const phone = useBreakpoint() === 'phone'
  const { ref: gridRef, width: gridWidth } = useElementWidthRem()
  // Names where the grid has room for them — the grid's own width, not the phone breakpoint: a phone held sideways
  // (874 wide, a day about 115 px) shows names too (review, 14.12.2026).
  const withLines = (gridWidth ?? 0) >= 34
  const slotsOf = (dateStr: string) => {
    const facts = { tasks: tasksLanded ? { ...calendar.countsOn(dateStr), names: calendar.namesOn(dateStr) } : undefined, ...lines.factsOf(dateStr) }
    // A kind not landed yet (or hidden) has no slot yet.
    return shownSlots(dayLines(facts), MONTH_KINDS.filter(k => !landed.includes(k)))
  }
  const monthSlots = new Map(monthDays.map(day => [day, slotsOf(day)]))
  // Each day keeps room for the most lines any day of the month has, so the month fits one screen; while lines are
  // still coming, the room the month took last time on this device (3 at first).
  // About how many 12px characters a day's line holds: a day is a seventh of the grid less the 0.25rem gaps, its
  // padding (0.75rem) and the emoji with its gap (1.125rem); a character is about 0.45rem (0.41 counted too many, and
  // the browser cut names below MIN_NAME_CHARS). A name is cut, never its tail; with too little room for both the tail
  // goes to a second row (monthLines.lineFit).
  const charsPerLine = Math.floor((((gridWidth ?? 0) - 1.5) / 7 - 1.875) / 0.45)
  const maxRoom = 2 * (MONTH_KINDS.length - hidden.length)
  const roomSoFar = Math.min(monthLineRoom([...monthSlots.values()], true, charsPerLine), maxRoom)
  const before = useRememberedCount(`${monthRoomKey(phone)}:lines`, roomSoFar, allLanded && withLines && !failed.length, 3)
  const lineRoom = allLanded ? roomSoFar : Math.min(monthLineRoom([...monthSlots.values()], false, charsPerLine, before), maxRoom)
  // A phone's marks: room for two rows only while more than three marks may share a day — the shown kinds until every
  // kind has landed, then the month's busiest day (a month with no day over three marks keeps one row).
  // Remembered like the lines' room: before the kinds land, the rows the month took last time on this device (else the
  // shown kinds' guess), so the grid doesn't move when the marks come.
  const narrowMarks = (gridWidth ?? 0) < 30
  const marksAtMost = Math.max(0, ...[...monthSlots.values()].map(sl => dayMarks(sl).length))
  const rowsNow = narrowMarks && marksAtMost > 3 ? 2 : 1
  const guessRows = narrowMarks && MONTH_KINDS.length - hidden.length > 3 ? 2 : 1
  const rowsBefore = useRememberedCount(`${monthRoomKey(phone)}:marks`, rowsNow, allLanded && !withLines && !failed.length, guessRows)
  const countRows: 1 | 2 = (allLanded ? rowsNow : rowsBefore) >= 2 ? 2 : 1

  return (
    <KeepRoom ids={monthRoomKey(phone)} loading={!allLanded} remember={!failed.length}>
    <Card>
      {/* One line at every width: under 23rem of card (a 402px phone) the month is cut to three letters
          ("Dec 2026"), the gaps tighten and the right side never shrinks. */}
      <div className="@container/monthhead mb-2">
      <div className="flex min-w-0 items-center justify-between gap-1 @[23rem]/monthhead:gap-2">
        <DateNav
          label={<MonthLabel date={viewDate} />}
          onPrev={() => setViewDate(p => subMonths(p, 1))}
          onNext={() => setViewDate(p => addMonths(p, 1))}
          onToday={() => setViewDate(new Date())}
          isToday={isSameMonth(viewDate, parseISO(today))}
          labelClassName="whitespace-nowrap text-lead font-semibold text-fg @[23rem]/monthhead:min-w-[120px]"
        />
        <div className="flex min-w-0 shrink items-center justify-end gap-1">
          {/* The iPhone filter (D10): one compact dropdown, the Day plan's choice. */}
          <ImportFilterPicker className="-mr-1" />
          {/* A failed read sits in the header row, so the grid under it never moves. */}
          {failed.length > 0 ? (
            <span role="alert" className="flex min-w-0 items-center gap-1 text-meta text-fg-muted">
              <Truncate className="min-w-0" fullText={`Couldn't load: ${failed.map(k => MONTH_KIND[k].label).join(', ')}`}>
                Couldn&apos;t load: {failed.map(k => MONTH_KIND[k].label).join(', ')}
              </Truncate>
              <Button size="sm" variant="ghost" tip="Retry — read the month again" onClick={() => { lines.retry(); if (tasksQ.isError) void tasksQ.refetch(); if (calendar.failed) void calendar.refetch() }}>Retry</Button>
            </span>
          ) : openCount > 0 && <TonePill tone="accent">{openCount} open</TonePill>}
        </div>
      </div>
      </div>

      <KindPicker hidden={hidden} onToggle={onToggle} />

      <div ref={gridRef}>
        <div className="mb-1 grid grid-cols-7">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(label => (
            <div key={label} className={cx('py-1 text-micro font-semibold uppercase text-fg-faint', withLines ? 'pl-1.5 text-left' : 'text-center')}>{label}</div>
          ))}
        </div>

        <div data-step-view={formatLocalDate(viewDate).slice(0, 7)} className={cx('grid grid-cols-7', withLines ? 'gap-1' : 'gap-0.5')}>
          {days.map(day => {
            const inMonth   = isSameMonth(day, viewDate)
            const current   = formatLocalDate(day) === today
            const selected  = highlightDate ? isSameDay(day, highlightDate) : false
            const clickable = !!onDayClick && inMonth
            const slots     = monthSlots.get(formatLocalDate(day)) ?? []
            // A public holiday: its number red, as on a Norwegian calendar, and its name beside it where there is room.
            const holiday   = holidayShort(formatLocalDate(day))
            const name      = dayAccessibleName([formatWeekdayDate(day, 'long'), holiday].filter(Boolean).join(' · '), slots)

            return (
              <button
                key={day.toISOString()}
                type="button"
                onClick={() => clickable && onDayClick?.(day)}
                disabled={!clickable}
                aria-pressed={selected}
                aria-label={name}
                title={name}
                className={cx(
                  'flex min-w-0 flex-col rounded-control tabular-nums transition-colors duration-150',
                  withLines ? 'items-stretch border px-1.5 pb-1.5 pt-1' : 'items-center py-1',
                  // A day of another month is its number only: it never stretches to its week's room.
                  !inMonth && 'self-start',
                  clickable ? 'border-line hover:bg-surface-hover'
                    : inMonth ? 'border-line'
                    : 'cursor-default border-transparent opacity-50',
                )}
              >
                <span data-tone={holiday ? 'danger' : undefined} className={cx('flex min-w-0 items-center gap-1', withLines ? 'self-start' : 'self-center')}>
                  <span className={cx(
                    dayCircle({ chosen: selected, today: current }, 'h-7 min-w-[1.75rem] shrink-0 font-semibold'),
                    big ? 'text-ui' : 'text-body',
                    !selected && !current && (holiday ? 'tone-text' : inMonth ? 'text-fg' : 'text-fg-faint'),
                  )}>
                    {day.getDate()}
                  </span>
                  {withLines && inMonth && holiday && <Truncate lines={2} className="tone-text min-w-0 text-left text-micro font-medium leading-3">{holiday}</Truncate>}
                </span>
                {inMonth && hidden.length < MONTH_KINDS.length && (withLines
                  ? <DayLines slots={slots} room={lineRoom} charsPerLine={charsPerLine} />
                  : <DayMarks slots={allLanded ? slots : []} rows={countRows} />)}
              </button>
            )
          })}
        </div>
      </div>
    </Card>
    </KeepRoom>
  )
}

/** One checkbox per kind, its emoji before the word and the box in the kind's tint: the key to the days below. */
function KindPicker({ hidden, onToggle }: { hidden: readonly MonthKind[]; onToggle: (k: MonthKind) => void }) {
  return (
    <div className="mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-0 sm:gap-x-4">
      {MONTH_KINDS.map(k => (
        <Checkbox key={k} checked={!hidden.includes(k)} onChange={() => onToggle(k)} label={MONTH_KIND[k].label} mark={MONTH_KIND[k].emoji} tip={MONTH_KIND[k].tip} tint={MONTH_KIND[k].tint} />
      ))}
    </div>
  )
}

/** A phone or a narrow grid (owner, 11.12.2026, asked what a phone's day shows: "Emoji marks" — "For example 🏋️ 📺 💸
 *  in each day, without names. The names are in the What happened list when you tap the day."): one emoji per kind
 *  with something, in the kinds' order; the room for `rows` rows is kept and the marks show once every shown kind
 *  has landed — they share one centred row, so a mark landing later would slide the others (THEME §5). */
function DayMarks({ slots, rows }: { slots: readonly MonthSlotLine[]; rows: 1 | 2 }) {
  const marks = dayMarks(slots)
  // Four marks sit 2 × 2 (never three and a lone one under them); five, 3 + 2.
  return (
    <span aria-hidden className={cx('mx-auto mt-0.5 flex max-w-full flex-wrap justify-center text-micro leading-3', rows === 2 ? 'h-6' : 'h-3', marks.length === 4 && 'w-7')}>
      {marks.map(m => <span key={m.kind} className="w-3.5 text-center">{m.emoji}</span>)}
    </span>
  )
}

/** A wide grid: the day's lines, one per kind with something, in the kinds' order, 12px, each led by its emoji.
 *  Every day keeps `room` lines (1rem each: the most any day of the month has) and each line shows once its kind has
 *  landed (`slots`: the kinds landed so far, top down — landedKinds), so no line moves down when a later read lands. */
function DayLines({ slots, room, charsPerLine }: { slots: readonly MonthSlotLine[]; room: number; charsPerLine: number }) {
  if (room <= 0) return null
  return (
    <span aria-hidden className="mt-0.5 flex min-w-0 flex-col text-left text-meta text-fg-2" style={{ minHeight: `${room}rem` }}>
      {slots.flatMap(s => (s.line ? [{ kind: s.kind, line: s.line }] : [])).map(({ kind, line }) => (
        <span key={kind} className="flex min-h-4 min-w-0 items-start gap-1 leading-4">
          <span className="w-3.5 shrink-0 text-center">{line.emoji}</span>
          <LineText line={line} charsPerLine={charsPerLine} />
        </span>
      ))}
    </span>
  )
}

/** One line's words: the name cut where the day ends, its tail (the state word, ✓, S2E11, "+N") never — beside it, or
 *  on the next row when the day is too narrow for both; the Tasks counts wrap once (monthLines.lineFit). */
function LineText({ line, charsPerLine }: { line: MonthLine; charsPerLine: number }) {
  const fit = lineFit(line, charsPerLine)
  if (fit.form === 'counts') return <Truncate lines={2} className="min-w-0">{fit.text}</Truncate>
  if (fit.form === 'wrap') {
    // Two lines: the name runs on and the ending (✓, S2E11, +N) stays whole at the end of the last line — never a
    // one-line name with its ending alone under it (review, 14.12.2026). The name is cut to the two lines' room.
    // The name's last word travels with the ending (no break between them), so the ending never sits alone.
    const name = wrapName(line.name, line.tail, charsPerLine)
    const cut = name.lastIndexOf(' ')
    const glued = cut > 0 && [...name.slice(cut + 1)].length + 1 + [...line.tail].length <= charsPerLine
    return (
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {glued ? `${name.slice(0, cut)} ` : `${name} `}
        <span className="whitespace-nowrap">{glued ? `${name.slice(cut + 1)}\u00a0` : ''}{line.tail}</span>
      </span>
    )
  }
  const tail = line.tail && <span className="shrink-0 whitespace-nowrap">{line.tail}</span>
  return (
    <span className="flex min-w-0 gap-1">
      <Truncate className="min-w-0">{line.name}</Truncate>
      {tail}
    </span>
  )
}

/** "December 2026", or "Dec 2026" in a narrow card (the full name is still read aloud). */
function MonthLabel({ date }: { date: Date }) {
  const full = formatMonthYear(date)
  const [month, year] = [full.slice(0, full.lastIndexOf(' ')), full.slice(full.lastIndexOf(' ') + 1)]
  return (
    <>
      <span aria-hidden>{month.slice(0, 3)}<span className="hidden @[23rem]/monthhead:inline">{month.slice(3)}</span> {year}</span>
      <span className="sr-only">{full}</span>
    </>
  )
}
