import { Suspense, useState, useEffect, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { addDays, startOfMonth, endOfMonth, isToday, isYesterday, isTomorrow, isSameDay, differenceInCalendarDays } from 'date-fns'
import { formatWeekdayDate, formatTime } from '../../../shared/utils/dateFormat'
import { DayAgenda } from '../components/DayAgenda'
import { WeekStrip } from '../components/WeekStrip'
import { DayQuickRail } from '../components/DayQuickRail'
import { TodaySummary } from '../components/TodaySummary'
import { DayLine } from '../components/summary/DayLine'
import { TasksPanel } from '../components/TasksPanel'
import { DailyHeroArt } from '../components/DailyHeroArt'
import { CalendarDays } from 'lucide-react'
import { DateNav } from '../../../shared/components/DateNav'
import { Button, Card, CardHeader, PageBoard, PageContainer, PageHeader, SegmentedControl, SkeletonTab, TonePill, type SegmentedOption, Truncate, useBoardStep } from '../../../shared/ui'
import { useTasksByMonth } from '../../todo/hooks/useTodos'
import { useCalendarTasks } from '../hooks/useCalendarTasks'
import { upcomingTimed } from '../monthLines'
import { useMonthKinds } from '../hooks/useMonthKinds'
import type { MonthKind } from '../monthKinds'
import { ItemImportMark } from '../../calendar/imports/ImportMark'
import { spanText } from '../../items/itemRules'
import { formatLocalDate, mondayOfStr } from '../../../shared/utils/dateUtils'
import { useFollowToday } from '../../../shared/hooks/useToday'
import { usePrefetchWeek } from '../../home/hooks/usePrefetchWeek'
import { DAY_BOARD, MONTH_BOARD, glanceInColumn, monthRoomKey, type DaySection, type PickerSection } from '../dailyBoards'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { rememberedLayout } from '../../../shared/hooks/useLayoutMemory'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { lazyPart } from '../../../shared/utils/lazyPage'

// ─────────────────────────────────────────────────────────────────────────────
//  DailyPage — one header: ‹ date › + context on the left, the period switcher
//  on the right (wraps under on phones). Today · Month · Tasks · Diary at every
//  width; another day is reached with ‹ › or a day in the week strip or the
//  month (the Yesterday, Tomorrow and Week tabs went, owner 23.11.2026).
// ─────────────────────────────────────────────────────────────────────────────

type Mode = 'day' | 'month' | 'tasks' | 'diary'

// The month calendar reads a month of every kind (its lines under the dates: Training's,
// Shop's and the year review's rules), so it loads on its own, read ahead once the page
// has settled (the view always opens on Today) — Daily's first download stays in budget.
const MonthWidget = lazyPart('daily-month', () => import('../components/MonthWidget').then(m => m.MonthWidget))
// The picked day's What happened reads the month's lines too, so it loads with them, apart from the first download.
const MonthDayHappened = lazyPart('daily-month-day', () => import('../components/MonthDayHappened').then(m => m.MonthDayHappened))
// The Diary reads every feature's day (health, supplements, Shop's money, the work log …), so it loads on its own
// too, read ahead with the month.
const DiaryView = lazyPart('daily-diary', () => import('../../diary/components/DiaryView').then(m => m.DiaryView))
const LATER_PARTS = [MonthWidget, MonthDayHappened, DiaryView]
/** The switcher's cell: Today lights only on today's day view; another day lights none. */
type Period = 'today' | 'month' | 'tasks' | 'diary' | 'other'

const PERIODS: SegmentedOption<Period>[] = [
  { value: 'today', label: 'Today' },
  { value: 'month', label: 'Month' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'diary', label: 'Diary' },
]

/** `?date=yyyy-MM-dd` (Home's week strip links here) → that local day, else null. */
function dateFromParam(raw: string | null): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
  const d = new Date(raw + 'T00:00:00')
  return Number.isNaN(d.getTime()) || formatLocalDate(d) !== raw ? null : d
}

/**
 * The one link that opens a view: `?date=D&view=diary` (the day story's notice, `day_story_ready`) opens that day's
 * Diary. Any other value is the day view, as before; the view stays component state from then on (no saved tab).
 */
function modeFromLink(view: string | null): Mode {
  return view === 'diary' ? 'diary' : 'day'
}

export function DailyPage() {
  const [searchParams] = useSearchParams()
  const dateParam = searchParams.get('date')
  const viewParam = searchParams.get('view')
  const [mode,     setMode]     = useState<Mode>(() => modeFromLink(viewParam))
  useIdlePreload(LATER_PARTS)
  const [viewDate, setViewDate] = useState<Date>(() => dateFromParam(dateParam) ?? new Date())
  // A new ?date= (or ?view=diary) while Daily is already open (render-time adjustment).
  const linkKey = `${dateParam ?? ''}|${viewParam ?? ''}`
  const [seenParam, setSeenParam] = useState(linkKey)
  if (seenParam !== linkKey) {
    setSeenParam(linkKey)
    const d = dateFromParam(dateParam)
    if (d) setViewDate(d)
    if (d || viewParam === 'diary') setMode(modeFromLink(viewParam))
  }

  useFollowToday(formatLocalDate(viewDate), day => setViewDate(new Date(`${day}T00:00:00`)))

  function handleDayClick(date: Date) {
    setViewDate(date)
    setMode('day')
  }

  const period: Period = mode !== 'day' ? mode : isToday(viewDate) ? 'today' : 'other'

  function pickPeriod(p: Period) {
    if (p === 'month' || p === 'tasks' || p === 'diary') { setMode(p); return }
    setViewDate(new Date())
    setMode('day')
  }

  const diff = differenceInCalendarDays(viewDate, new Date())
  const { greeting, timeStr } = useGreeting()
  // One header for every section: the page's width and the same lines, so the date and the period switcher never move
  // or resize between Today, Month, Tasks… (owner, 31.10.2026: "the layout should not move while navigating between
  // sections"; 23.11.2026: and the same width as every page's header).

  // The viewed date's line shows in every section (the date above it does too).
  const context = isToday(viewDate) ? `${greeting} · ${timeStr}`
    : isYesterday(viewDate) ? 'Yesterday'
    : isTomorrow(viewDate)  ? 'Tomorrow'
    : diff > 0 ? `In ${diff} day${diff !== 1 ? 's' : ''}`
    : `${Math.abs(diff)} day${Math.abs(diff) !== 1 ? 's' : ''} ago`

  return (
    <PageContainer>
      <div className="min-w-0">
      <PageHeader
        showTitle
        steady
        art={<DailyHeroArt />}
        title={
          <DateNav
            size="md"
            label={formatWeekdayDate(viewDate)}
            // One width for every day (the widest, "Wed 04.11.2026", is 7.84em; "Fri" is 6.9em): the arrows and
            // Today never move when ‹ › change the date.
            labelClassName="w-[7.9em] text-head font-bold tracking-tight text-fg sm:text-page"
            onPrev={() => { setViewDate(d => addDays(d, -1)); setMode(m => (m === 'diary' ? m : 'day')) }}
            onNext={() => { setViewDate(d => addDays(d,  1)); setMode(m => (m === 'diary' ? m : 'day')) }}
            onToday={() => { setViewDate(new Date()); setMode(m => (m === 'diary' ? m : 'day')) }}
            // The date's own Today link: shown only off today, whichever view is open (never beside the Today segment).
            isToday={isToday(viewDate)}
            value={formatLocalDate(viewDate)}
            onPick={d => { setViewDate(new Date(`${d}T12:00:00`)); setMode(m => (m === 'diary' ? m : 'day')) }}
          />
        }
        subtitle={<span className="block pl-1 tabular-nums"><DayLine oneLine date={formatLocalDate(viewDate)} lead={context} /></span>}
        actions={
          <>
            <div className="w-full sm:hidden">
              <SegmentedControl view fullWidth options={PERIODS} value={period} onChange={pickPeriod} />
            </div>
            <div className="hidden max-w-full overflow-x-auto scrollbar-none sm:block">
              <SegmentedControl view options={PERIODS} value={period} onChange={pickPeriod} />
            </div>
          </>
        }
      />

      {mode === 'day' && <DaySection date={viewDate} onDayClick={handleDayClick} onOpenTasks={() => setMode('tasks')} />}
      {mode === 'month' && <MonthSection onDayClick={handleDayClick} selectedDate={viewDate} />}
      {mode === 'tasks' && <TasksPanel />}
      {mode === 'diary' && <div data-step-view={formatLocalDate(viewDate)}><Suspense fallback={<SkeletonTab />}><DiaryView day={formatLocalDate(viewDate)} /></Suspense></div>}
      </div>
    </PageContainer>
  )
}

function useGreeting() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])
  const h = now.getHours()
  const greeting = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  return { greeting, timeStr: formatTime(now) }
}

// One unified day view: the schedule hero (week strip + Schedule + Tasks in
// one card), the quick rail and the glance board (TodaySummary), placed per
// width by Daily's PageBoard (dailyBoards.ts → DAY_BOARD). Boxes never change
// position with the day's content.
function DaySection({ date, onDayClick, onOpenTasks }: { date: Date; onDayClick: (d: Date) => void; onOpenTasks?: () => void }) {
  const sections: Record<DaySection, ReactNode> = {
    hero: <DayHero date={date} onDayClick={onDayClick} />,
    rail: <DayQuickRail date={date} onOpenTasks={onOpenTasks} />,
    glance: <DayGlance date={date} />,
  }
  return <PageBoard sections={sections} layout={DAY_BOARD} stackGap="gap-5 sm:gap-6" />
}

function DayGlance({ date }: { date: Date }) {
  return <TodaySummary date={date} hideLabel={glanceInColumn(useBoardStep())} />
}

// The week strip over the day's ONE list (DayAgenda): Anytime, the timed rows
// and Done in one column on a phone; from a 54rem card the timed rows and
// Anytime side by side (split by time, never by table — owner, 15.10.2026).
function DayHero({ date, onDayClick }: { date: Date; onDayClick: (d: Date) => void }) {
  // The strip's week is read ahead, so a picked day shows at once (owner, 16.10.2026: "why is it so slow to change date?").
  usePrefetchWeek(mondayOfStr(formatLocalDate(date)))
  return (
    <Card padded={false} className="w-full overflow-hidden">
      <WeekStrip viewDate={date} onDayClick={onDayClick} />
      <DayAgenda date={date} bare />
    </Card>
  )
}

// Month — the calendar plus the picked day's editable schedule IN PLACE
// (picking a day does not navigate away; "Open day" does). With no day
// picked, the pane lists upcoming activities; on a wide page both show at
// once and the picked day defaults to today.
function MonthSection({ onDayClick, selectedDate }: { onDayClick: (d: Date) => void; selectedDate: Date }) {
  const [picked, setPicked] = useState<Date | null>(!isToday(selectedDate) ? selectedDate : null)
  const focus = picked ?? new Date()
  // The kinds shown are the calendar's checkboxes; the picked day's What happened follows them.
  const { hidden, toggle } = useMonthKinds()

  // Until its code is in (only before the idle read-ahead): a card of the calendar's own height — the one it took
  // last time on this device (KeepRoom in MonthWidget), else about a month's with three lines a day.
  const phone = useBreakpoint() === 'phone'
  const monthRoom = rememberedLayout(monthRoomKey(phone))
  const picker = (
    <Suspense fallback={<Card aria-busy="true" style={{ minHeight: `${typeof monthRoom === 'number' && monthRoom > 0 ? monthRoom : phone ? 24 : 40}rem` }} />}>
      <MonthWidget big hidden={hidden} onToggle={toggle} onDayClick={setPicked} highlightDate={picked ?? undefined} />
    </Suspense>
  )
  const pickedOrUpcoming = picked
    ? <PickedDay date={picked} hidden={hidden} onOpenDay={() => onDayClick(picked)} onShowUpcoming={() => setPicked(null)} />
    : <UpcomingActivities onPick={setPicked} />

  const sections: Record<PickerSection, ReactNode> = {
    // Month on a narrow page: calendar and pane side by side once the page is 56rem wide.
    pair: (
      <div className="grid grid-cols-1 justify-start gap-4 sm:gap-5 @[56rem]/page:grid-cols-[minmax(0,28rem)_minmax(0,32rem)]">
        {picker}
        <div className="min-w-0">{pickedOrUpcoming}</div>
      </div>
    ),
    picker,
    pickedOrUpcoming,
    picked: <PickedDay date={focus} hidden={hidden} onOpenDay={() => onDayClick(focus)} />,
    upcoming: <UpcomingActivities onPick={setPicked} />,
  }
  return <PageBoard sections={sections} layout={MONTH_BOARD} />
}

// The header row of a picked-day card: the day (or what the card holds) and
// its actions. The actions slot always keeps a small button's height (36px,
// 44px on touch), so cards side by side share one top line with or without
// actions.
function DayCardHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line py-1.5 pl-4 pr-2 sm:pl-5">
      <Truncate as="h2" className="min-w-0 flex-1 text-lead font-semibold text-fg">{title}</Truncate>
      <div className="flex min-h-9 shrink-0 items-center gap-1 [@media(pointer:coarse)]:min-h-11">{children}</div>
    </div>
  )
}

// The picked day's schedule in one card (its top lines up with the cards beside it), then what else the day's cell
// shows — watched, spent, trained without a plan (MonthDayHappened). With two actions in a 24rem pane the long date
// would be cut, so it shortens.
function PickedDay({ date, hidden, onOpenDay, onShowUpcoming }: { date: Date; hidden: readonly MonthKind[]; onOpenDay: () => void; onShowUpcoming?: () => void }) {
  return (
    <Card padded={false} className="min-w-0 overflow-hidden">
      <DayCardHeader title={formatWeekdayDate(date, onShowUpcoming ? 'short' : 'long')}>
        <Button variant="ghost" size="sm" onClick={onOpenDay}>Open day</Button>
        {onShowUpcoming && <Button variant="ghost" size="sm" onClick={onShowUpcoming}>Upcoming</Button>}
      </DayCardHeader>
      <DayAgenda date={date} bare />
      <Suspense fallback={null}><MonthDayHappened date={date} hidden={hidden} /></Suspense>
    </Card>
  )
}

// Upcoming open tasks with a time (today onward) grouped by day, by the calendar's own rule — an anytime task is the
// Day plan's only (owner, 07.12.2026: "Yes, drop them there too"; monthLines.upcomingTimed). Tapping a day selects
// it in the calendar (in place, no navigation).
function UpcomingActivities({ onPick }: { onPick: (d: Date) => void }) {
  const today = new Date()
  const todayStr = formatLocalDate(today)
  const end = endOfMonth(addDays(today, 45))
  const { data: tasks } = useTasksByMonth(startOfMonth(today), end)
  const { timed } = useCalendarTasks(todayStr, formatLocalDate(end), tasks)
  const days = upcomingTimed(timed, todayStr)

  return (
    <Card>
      <CardHeader variant="label" icon={<CalendarDays />} title="Upcoming" />
      {days.length === 0 ? (
        <p className="py-2 text-body text-fg-muted">Nothing scheduled ahead. Tap a day in the calendar to plan it.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {days.slice(0, 14).map(([dateStr, items]) => {
            const d = new Date(dateStr + 'T00:00:00')
            return (
              <div key={dateStr}>
                <button
                  type="button"
                  onClick={() => onPick(d)}
                  className="flex min-h-[44px] items-center gap-2 text-body font-semibold text-fg-2 hover:text-accent-600"
                >
                  {formatWeekdayDate(d)}
                  {isSameDay(d, today) && <TonePill tone="accent">Today</TonePill>}
                </button>
                <ul className="flex flex-col gap-1 border-l-2 border-line pl-1">
                  {items.map(({ task, time, span }) => (
                    <li key={task.id} className="flex items-center gap-2 py-0.5 pl-2 text-body text-fg-2">
                      {/* A later day of an iPhone event over several days (D9): which day, not 00:00. */}
                      <span className="w-10 shrink-0 text-meta tabular-nums text-fg-muted" title={span ? spanText(span) : undefined}>
                        {span ? `Day ${span.n}` : time.slice(0, 5)}
                      </span>
                      <Truncate className="min-w-0">{task.title}</Truncate>
                      <ItemImportMark refs={{ taskId: task.id, scheduleBlockId: task.schedule_block_id }} className="shrink-0" />
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
