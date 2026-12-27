import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { endOfWeek, parseISO, startOfWeek, subDays } from 'date-fns'
import { Plus } from 'lucide-react'
import { useScheduleBlocks, useSpanBlocks, useTimeBlocks } from '../hooks/useSchedule'
import { useImportFilter, useImportView } from '../../calendar/imports/useImportMarks'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { spanLastDay } from '../../items/itemRules'
import { useDayTasks, useTasksByIds, useTasksByWeek } from '../../todo/hooks/useTodos'
import { ToDoItem } from '../../todo/components/ToDoItem'
import { useDayPlanContext } from '../../training/hooks/usePlanContext'
import { useOpenWishes } from '../../wishes/hooks/useWishes'
import { useEntityModal } from '../../../shared/modals'
import { useTickHold } from '../../../shared/hooks/useTickHold'
import { useHourNow } from '../../../shared/hooks/useHourNow'
import { surelyNarrower, useElementWidthRem } from '../../../shared/hooks/useElementWidth'
import { rememberLayout, rememberedLayout, useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { countTasks, dayTasks, inOldPlace, isOpenTask, isOverdueOn } from '../../todo/taskRules'
import { FailedRead } from '../../../shared/components/FailedRead'
import { Rolling, Button, EmptyLine, FoldArrow, KeepRoom, RowList, ShowAll, Skeleton, ToneDot, TonePill, Truncate, cx } from '../../../shared/ui'
import { DoneMark } from '../../../shared/ui/DoneMark'
import { formatDurationMinutes } from '../../../shared/utils/formatDuration'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { aheadOnDay, buildDaySchedule, plannedMinutes } from '../daySchedule'
import { buildDayRows, carriedToToday, dayRowCounts, hourLabel, repeatDayKeys, repeatDayRequest, repeatsToDoOn, rowTimeZone, untilLabel, type DayRow } from '../dayItems'
import { zoneTag } from '../../../shared/utils/timeZone'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { PHONE_LIST } from '../../todo/phoneRow'
import { foldDay, FRESH_MS } from '../foldedDay'
import {
  ContinuationRow, LinkedTaskRow, NowMarker, RepeatRow, SlotRow, TimeGutter, TrainingRow,
} from './DayAgendaRows'
import { OpenWishesRow, OpenWishesRowSkeleton, UndatedThisWeek, UndatedThisWeekSkeleton } from './DayAgendaExtras'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { DayDates } from '../../dates/components/DayDates'

// ─────────────────────────────────────────────────────────────────────────────
//  DayAgenda — Daily's day as ONE list (owner, 15.10.2026: "one item"). It
//  replaced two panes side by side — Schedule (slots, repeating plans, then
//  Google events; "Add") and Tasks (the day's tasks; "Add task") — where a task with
//  its slot showed twice and a repeat could not be ticked. The rows come from
//  dayItems.ts (pure), built over the reads the day already had: the day list
//  (useDayTasks — never filtered, NEVER_HIDES), the one day schedule
//  (daySchedule.ts: slots, yesterday's tails, repeating plans) and the tasks
//  of the day's slots. Google Calendar's own events went with Google Calendar
//  (25.11.2026); no task row went with them (NEVER_HIDES).
//
//  Split by TIME, never by table:
//   - phone / narrow card: Anytime first, then the timed rows in time order
//     with the now-marker (today), then Done and Cancelled;
//   - from a 54rem card (laptop): the timed rows in one column, Anytime (then
//     Done, Cancelled) in the other.
//  A ticked timed row stays dimmed in its slot; a repeat day that passed with
//  no tick stays on its day as Missed. ONE Add (the one sheet, this day as its
//  date). Every editor opens through useEntityModal by id.
// ─────────────────────────────────────────────────────────────────────────────

// `bare` — a pane inside a parent surface (Daily's hero card, the picked-day
// card); without it the list draws its own card.
/** `addButton: false` — the caller has its own way to add (Home's quick add), so the day shows one Add.
 *  `folded` (Home on a phone) — today shows what matters now (foldedDay.foldDay): the overdue ones as one line with their
 *  number, then a few rows; "All · n" puts the whole list, with its two bands, in their place. Another day is the whole
 *  list. What is opened stays open while the card is on screen; nothing of it is remembered. */
export function DayAgenda({ date, bare = false, addButton = true, folded = false, datesSaid = false }: { date: Date; bare?: boolean; addButton?: boolean; folded?: boolean; datesSaid?: boolean }) {
  const day = formatLocalDate(date)
  const prevDay = formatLocalDate(subDays(date, 1))
  const today = useTodayStr()
  const viewingToday = day === today
  // The clock goes on while the card is open: what is on now and next (the folded day, the now-line) follows it.
  const nowHour = useHourNow()

  const modal = useEntityModal()
  const phone = useBreakpoint() === 'phone'
  const [allShown, setAllShown] = useState(false)
  const [lateShown, setLateShown] = useState(false)

  // The reads the day always had.
  const list = useDayTasks(day)
  const { data: templates = [], isLoading: templatesLoading, isError: templatesError, refetch: refetchTemplates } = useScheduleBlocks()
  const { data: blocks = [], isLoading: blocksLoading, isError: blocksError, refetch: refetchBlocks } = useTimeBlocks(day)
  const { data: prevBlocks = [], isLoading: prevLoading, isError: prevError, refetch: refetchPrev } = useTimeBlocks(prevDay)
  // iPhone events over several days that started before this day and cover it (220, D9): a read that only adds rows.
  const { data: spans = [], isLoading: spansLoading, isError: spansError } = useSpanBlocks(day)
  // D8 and the iPhone filter (D10): an unticked calendar's items, and those the filter leaves out, are left out of the
  // view — rows and counts (the marks; the reads stay as they are: NEVER_HIDES).
  const hidden = useImportView()
  const { choices: filterChoices } = useImportFilter()
  // The two extras' reads (open wishes, this week's undated tasks) start with the day's. They are bands of their
  // own, never part of the list's order: the list doesn't wait for them, and each keeps its room while it loads
  // where it showed last time (THEME.md §5).
  const { data: wishes = [], isLoading: wishesLoading, isError: wishesError } = useOpenWishes()
  const weekStart = startOfWeek(parseISO(today), { weekStartsOn: 1 })
  const { data: weekTasks = [], isLoading: weekLoading, isError: weekError } = useTasksByWeek(weekStart, endOfWeek(weekStart, { weekStartsOn: 1 }))
  const floating = useMemo(() => weekTasks.filter(t => !t.due_date && isOpenTask(t)), [weekTasks])
  const wishesRoom = useRememberedFlag('dayList:wishes', wishes.length > 0, !wishesLoading && !wishesError)
  const undatedRoom = useRememberedFlag('dayList:undated', floating.length > 0, !weekLoading && !weekError)
  const wishesBand = wishesLoading ? wishesRoom && <OpenWishesRowSkeleton /> : <OpenWishesRow wishes={wishes} />
  const undatedBand = weekLoading ? undatedRoom && <UndatedThisWeekSkeleton /> : <UndatedThisWeek floating={floating} />

  // A repeat's day that is a task (156, made on its day) is that day's row and
  // state — also when it closed on another day (ticked late or ahead).
  const dayList = useMemo(() => [...list.open, ...list.done, ...list.cancelled], [list.open, list.done, list.cancelled])
  const withRepeatDays = useMemo(() => [...list.repeatDays, ...dayList], [list.repeatDays, dayList])
  const items = useMemo(
    () => buildDaySchedule({ date: day, blocks, prevBlocks, templates, dayTasks: withRepeatDays, spans: spansError ? [] : spans }),
    [day, blocks, prevBlocks, templates, withRepeatDays, spans, spansError],
  )
  // A slot whose task is not on this day's list (its date is another day) still ticks: its task by id.
  const onList = new Set(dayList.map(t => t.id))
  const linkedIds = [...new Set([...blocks, ...prevBlocks, ...spans].map(b => b.task_id).filter((id): id is string => !!id && !onList.has(id)))].sort()
  const linked = useTasksByIds(linkedIds)
  const linkedTasks = linked.data ?? []
  // A task ticked a moment ago waits in its place, ticked (useTickHold); every count below uses the real list.
  const held = useTickHold()
  const placed = useMemo(() => (held.size === 0 ? list : dayTasks(inOldPlace(list.all, held), day, today)), [list, held, day, today])
  const realTask = held.size === 0 ? null : new Map(list.all.map(t => [t.id, t]))
  const rows = buildDayRows({ day, today, tasks: placed, items, linkedTasks, repeatDays: list.repeatDays, hidden })
  // An iPhone event over several days still on (D9) is never carried to today: its last day by its task.
  const spanLast = new Map([...blocks, ...spans].filter(b => b.end_date && b.task_id).map(b => [b.task_id!, spanLastDay(b)]))
  // The card's minute clock as a moment: a row just added goes behind "All" by itself later.
  const clock = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, Math.floor(nowHour * 60)).getTime()
  const fold = folded && viewingToday ? foldDay(rows, {
    nowHour,
    isLate: r => r.kind === 'task' && r.state === 'open' && !!r.task && isOverdueOn(r.task, today, spanLast.get(r.task.id)),
    isHeld: r => held.has(r.key) || (!!r.task && held.has(r.task.id)),
    isFresh: r => !!r.task?.created_at && clock - Date.parse(r.task.created_at) < FRESH_MS,
  }) : null
  const short = !!fold && !allShown
  // The list is one order across its reads (tasks, slots, repeats, the slots' tasks): it shows once they have all
  // answered, so a row never lands between rows already drawn.
  const firstAnswer = !list.isLoading && !templatesLoading && !blocksLoading && !prevLoading && !spansLoading
    && !(linkedIds.length > 0 && (linked.isLoading || linked.isPlaceholderData))
  // The loading copy is the day's first answer only. Once the list is drawn, a later read keeps the rows on screen:
  // a delete or a move takes a task off the cached list while its slot is still cached, so the slot's task is read
  // by id under a new key — that used to put the whole list back into skeleton rows for a round trip.
  const [drawnDay, setDrawnDay] = useState<string | null>(null)
  if (firstAnswer && drawnDay !== day) setDrawnDay(day)
  const listReady = firstAnswer || drawnDay === day
  const settled = listReady
  // A failed read is one line, never this day's room for the next visit — the slots' and plans' reads too: without
  // them the list silently dropped the day's slots and its Next line named the wrong one (owner-critic, 07.11.2026).
  const failed = list.isError || templatesError || blocksError || prevError
  const retryFailed = () => {
    if (list.isError) void list.refetch()
    if (templatesError) void refetchTemplates()
    if (blocksError) void refetchBlocks()
    if (prevError) void refetchPrev()
  }

  // A repeat's day that is a task already counts with the tasks, never twice.
  // A past day's open tasks that today carries count on today, not here (their rows stay, "On today").
  const shownTasks = (ts: typeof list.open) => ts.filter(t => !hidden({ taskId: t.id, scheduleBlockId: t.schedule_block_id }))
  const shownOpen = shownTasks(list.open)
  const shownDay = [...shownOpen, ...shownTasks(list.done), ...shownTasks(list.cancelled)]
  const dayCounts = shownDay.length === dayList.length ? list.counts : countTasks(shownDay, day, today)
  const counts = dayRowCounts(dayCounts, repeatsToDoOn(templates, day, today, repeatDayKeys(withRepeatDays)),
    shownOpen.filter(t => carriedToToday(t, day, today, spanLast.get(t.id))).length)
  // Repeat days that passed with no tick: on their day, never carried over
  // (yesterday's tail past midnight is yesterday's day, not one of today's).
  const missed = [...rows.timed, ...rows.anytime].filter(r => r.kind === 'repeat' && r.state === 'missed' && !r.spillover).length
  const planned = plannedMinutes(items)
  const next = viewingToday && !failed ? aheadOnDay(items, true, nowHour)[0] : undefined
  const planCtx = useDayPlanContext(day, rows.timed.some(r => r.kind === 'training') || rows.anytime.some(r => r.kind === 'training'))

  // Until every read has answered, the list keeps the room it took when this day last loaded (THEME.md §5): what
  // sits under the card stays where it is drawn, for a busy day and an empty one alike. Two columns from 54rem.
  const { ref: rootRef, width } = useElementWidthRem<HTMLDivElement>()
  const cols: 1 | 2 = width != null && width >= 54 ? 2 : 1
  // A phone's list is one column whatever it measures: it is drawn at once, not after a look at its width.
  const colsKnown = width != null || surelyNarrower(54)
  // The phone's rows are lower and Home's folded day is another list: each its own memory.
  const kind = folded && viewingToday ? 'fold' : phone ? 'phone' : ''
  const roomIds = viewingToday ? [roomKey(day, cols, kind), todayRoomKey(cols, kind)] : [roomKey(day, cols, kind)]
  // Folded, the first rows are that very thing: no line for it — and none while it isn't known yet whether it folds.
  const hasNext = !!next && !short && (kind !== 'fold' || settled)
  const nextRoom = viewingToday && !settled && !hasNext && rememberedNext(day, kind)
  // What was opened is not the room of the next visit: it starts folded.
  const asNextVisit = !failed && !(fold && (allShown || lateShown))
  useEffect(() => { if (settled && asNextVisit && viewingToday) rememberNext(day, hasNext, kind) }, [settled, asNextVisit, viewingToday, day, hasNext, kind])

  // ONE Add: the one sheet, this day as its date (the section follows the
  // date: taskRules.sectionForDay — Today for today, else Backlog).
  function openAdd(time?: string) {
    modal.open({ kind: 'task', defaults: { date: day, dueDate: day, section: list.section, ...(time ? { startTime: time, scheduled: true } : {}) } })
  }

  // The editor of whatever the row is, by id (a continuation opens yesterday's thing).
  function openRow(r: DayRow) {
    const i = r.item
    if (r.kind === 'training' && i) return modal.open({ kind: 'training-session', plan: { kind: i.kind === 'recurring' ? 'recurring' : 'block', id: i.canonicalId, date: i.planDate } })
    if (i?.kind === 'recurring') return modal.open(repeatDayRequest(i.canonicalId, i.planDate))
    if (i?.taskId) return modal.open({ kind: 'task', id: i.taskId })
    if (i) return modal.open({ kind: 'time-block', id: i.canonicalId })
    if (r.task) return modal.open({ kind: 'task', id: r.task.id })
  }

  const isPast = (r: DayRow) => viewingToday && r.startHour !== null && (r.endHour ?? r.startHour) <= nowHour
  const isActive = (r: DayRow) => viewingToday && r.startHour !== null && r.endHour !== null && r.startHour <= nowHour && r.endHour > nowHour

  function renderRow(r: DayRow): ReactNode {
    // A continuation that carries its open overdue task (dayItems.continuationTakesTask) is that task's row today.
    if (r.spillover && !r.carriesTask) return <ContinuationRow row={r} past={isPast(r)} onOpen={() => openRow(r)} />
    switch (r.kind) {
      case 'training': return <TrainingRow row={r} planCtx={planCtx} nowHour={nowHour} active={isActive(r)} />
      case 'repeat':   return <RepeatRow row={r} active={isActive(r)} />
      case 'slot':     return <SlotRow row={r} past={isPast(r)} active={isActive(r)} />
      case 'task':
        if (!r.task) return <LinkedTaskRow row={r} />
        return (
          <div className={cx(r.state !== 'open' && 'opacity-60')}>
            {/* A past day's row whose open task today's list carries (dayItems.carriedToToday): its old place. */}
            <ToDoItem task={realTask?.get(r.task.id) ?? r.task} carried={r.carried} span={r.span} />
          </div>
        )
    }
  }

  // The now-line sits before the first row that starts later (or after the last).
  const nowAt = viewingToday ? rows.timed.findIndex(r => r.startHour! > nowHour) : -2
  // Times on another clock than the phone's (183): said once in the heading when every timed row shares it ("Oslo time"),
  // else under each row that differs.
  const rowZones = rows.timed.map(r => zoneTag(rowTimeZone(r)))
  const sharedZone = rowZones.length > 0 && rowZones.every(z => z !== null && z === rowZones[0]) ? rowZones[0] : null
  const timedRow = (r: DayRow) => (
    <div className={cx('flex min-w-0 items-stretch', phone ? '[--tick-w:36px]' : 'gap-1.5')}>
      {/* Folded, the list has no heading that says the zone. */}
      <TimeGutter row={r} hideZone={!!sharedZone && !short} />
      <div className="min-w-0 flex-1">{renderRow(r)}</div>
    </div>
  )
  const timedList = (
    <RowList scope={day} className={phone ? '-mr-3 flex flex-col' : 'flex flex-col gap-1'}>
      {rows.timed.map((r, n) => (
        <div key={r.key} className={phone ? 'flex flex-col' : 'flex flex-col gap-1'}>
          {nowAt === n && <NowMarker hour={nowHour} />}
          {timedRow(r)}
        </div>
      ))}
      {nowAt === -1 && rows.timed.length > 0 && <NowMarker hour={nowHour} />}
    </RowList>
  )
  const list1 = (rs: DayRow[]) => <RowList scope={day} className={phone ? cx('flex flex-col', PHONE_LIST) : 'flex flex-col gap-1'}>{rs.map(r => <div key={r.key}>{renderRow(r)}</div>)}</RowList>

  const allDone = counts.done > 0 && counts.open === 0 && missed === 0
  const nothing = rows.timed.length + rows.anytime.length + rows.done.length + rows.cancelled.length === 0

  return (
    // The container is the whole pane (its padding included), so the columns
    // split where the card is 54rem wide, as the two panes did.
    <div ref={rootRef} data-step-view={day} className={cx('@container', !bare && 'card')}>
    <div className={cx('p-4 sm:p-5', phone && '!pt-2.5')}>
      <div className={cx('flex items-center justify-between gap-2', phone ? 'mb-2' : 'mb-3')}>
        <div className="min-w-0">
          {/* min-h-5: the count pill's height, so the row doesn't grow when the counts land. */}
          <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="section-label">Day plan</h2>
            {counts.open > 0 && <TonePill tone="accent">{counts.open} open</TonePill>}
            {/* The day's last one done: the counter becomes one ✓ and says so. */}
            {/* Always there (nothing is drawn until then): the first one done can be the last. */}
            <DoneMark done={allDone} of={listReady && !failed ? day : null} className="-mr-1" />
            {counts.done > 0 && (
              <span className="text-meta tabular-nums text-fg-muted">
                {allDone && 'All '}<Rolling of={listReady ? day : null}>{counts.done}</Rolling> done
              </span>
            )}
            {missed > 0 && <span className="text-meta tabular-nums text-fg-muted">{missed} missed</span>}
          </div>
          {/* Today's "Next:" line keeps its room while the day loads — when it showed last time. */}
          {nextRoom && <span aria-hidden className="mt-0.5 flex h-4 items-center"><Skeleton className="h-3 w-40" /></span>}
          {next && hasNext && (next.inProgress ? (
            <Truncate as="p" className="mt-0.5 text-meta text-fg-muted" fullText={`Now: ${next.title} until ${untilLabel(next.endHour)}`}>
              Now: <span className="font-semibold text-fg-2">{next.title}</span> until {untilLabel(next.endHour)}
            </Truncate>
          ) : (
            <Truncate as="p" className="mt-0.5 text-meta text-fg-muted" fullText={`Next: ${next.title} at ${hourLabel(next.startHour)}`}>
              Next: <span className="font-semibold text-fg-2">{next.title}</span> at {hourLabel(next.startHour)}
            </Truncate>
          ))}
        </div>
        <div className="flex min-w-0 shrink-0 items-center gap-1.5">
          {filterChoices.length > 2 && <Suspense fallback={null}><ImportFilterPicker /></Suspense>}
          {addButton && <Button variant="primary" size="sm" icon={<Plus />} onClick={() => openAdd()}>Add</Button>}
        </div>
      </div>

      {!datesSaid && <DayDates day={day} className={phone ? 'mb-2' : 'mb-3'} />}
      <KeepRoom ids={roomIds} loading={!settled || !colsKnown} first={ROOM_DEFAULT_REM[cols]} remember={asNextVisit}>
      {!listReady ? <ListSkeleton rem={listRoom(roomIds, cols)} phone={phone} /> : failed ? (
        // A failed read must never look like an empty day, or a day without its slots.
        <FailedRead what={list.isError ? "the day's tasks" : "the day's plan"} onRetry={retryFailed} />
      ) : nothing ? (
        <>
          <div className="mb-1.5 empty:hidden">{wishesBand}</div>
          {/* An empty day: quick adds at a time instead of an empty grid. */}
          <div className="flex flex-col gap-1.5 pb-3">
            <EmptyLine>Nothing planned.</EmptyLine>
            <div className="flex flex-wrap items-center gap-1.5">
              {[['Morning', '09:00'], ['Afternoon', '13:00'], ['Evening', '19:00']].map(([label, t]) => (
                <button key={t} type="button" onClick={() => openAdd(t)} className="chip min-h-[44px]">
                  <Plus className="h-3.5 w-3.5" aria-hidden /> {label} <span className="tabular-nums text-fg-muted">{t}</span>
                </button>
              ))}
            </div>
          </div>
          {undatedBand}
        </>
      ) : fold && short ? (
        <div className="flex flex-col gap-1.5">
          {fold.late.length > 0 && (
            <section aria-label="Overdue">
              <button type="button" onClick={() => setLateShown(v => !v)} aria-expanded={lateShown} data-tone="danger"
                className="tone-soft flex min-h-9 w-full items-center gap-2 rounded-row px-3 text-left text-body font-semibold press-feedback">
                <ToneDot tone="danger" />
                <span className="tone-text flex-1 tabular-nums">{fold.late.length} overdue</span>
                <FoldArrow open={lateShown} />
              </button>
              {lateShown && <div className="pt-1">{list1(fold.late)}</div>}
            </section>
          )}
          <RowList scope={day} className="flex flex-col">
            {fold.started.map((r, n) => (
              <div key={r.key} className="-mr-3">
                {timedRow(r)}
                {/* What is above it has started or passed; what comes next is under it. */}
                {n === fold.started.length - 1 && <NowMarker hour={nowHour} />}
              </div>
            ))}
            {fold.next.map(r => <div key={r.key} className="-mr-3">{timedRow(r)}</div>)}
            {fold.anytime.map(r => <div key={r.key} className={PHONE_LIST}>{renderRow(r)}</div>)}
          </RowList>
        </div>
      ) : (
        // One list of parts, every part a direct child. Phone: a column in
        // `order` — Anytime (the wishes row above it) · Schedule · Done ·
        // Cancelled · this week's undated. From a 54rem card: a grid with the
        // Schedule in column 1 across every row and the rest stacked in column
        // 2; the last row is 1fr, so a tall Schedule grows that row and never
        // stretches the gaps between Anytime and Done (spacing is margins, so
        // a part that isn't there leaves no gap).
        <RowList scope={day} className={cx('flex flex-col', phone ? 'gap-2' : 'gap-3', '@[54rem]:grid @[54rem]:grid-cols-2 @[54rem]:grid-rows-[auto_auto_auto_auto_auto_1fr] @[54rem]:items-start @[54rem]:gap-x-6 @[54rem]:gap-y-0 @[72rem]:grid-cols-[minmax(0,38rem)_minmax(0,34rem)]')}>
          <div className={cx('order-1 empty:hidden', RIGHT, '@[54rem]:row-start-1 @[54rem]:mb-3')}>{wishesBand}</div>
          {/* In one column an empty Anytime is not there at all, so its last row takes the heading with it. */}
          {(rows.anytime.length > 0 || cols === 2) && (
            <Group label="Anytime" empty="Nothing without a time" className={cx('order-1', RIGHT, '@[54rem]:row-start-2')} count={rows.anytime.length}>
              {list1(rows.anytime)}
            </Group>
          )}
          <Group
            label="Schedule"
            note={[planned > 0 ? `${formatDurationMinutes(planned)} planned` : null, sharedZone ? `${sharedZone} time` : null].filter(Boolean).join(' · ') || undefined}
            empty="Nothing at a set time"
            className="order-2 @[54rem]:col-start-1 @[54rem]:row-start-1 @[54rem]:row-end-7"
            count={rows.timed.length}
          >
            {timedList}
          </Group>
          {rows.done.length > 0 && (
            <Group label="Done" className={cx('order-3', RIGHT, '@[54rem]:row-start-3 @[54rem]:mt-3')} count={rows.done.length}>
              {list1(rows.done)}
            </Group>
          )}
          {rows.cancelled.length > 0 && (
            <Group label="Cancelled" className={cx('order-4', RIGHT, '@[54rem]:row-start-4 @[54rem]:mt-3')} count={rows.cancelled.length}>
              <div className="opacity-60">{list1(rows.cancelled)}</div>
            </Group>
          )}
          <div className={cx('order-5 empty:hidden', RIGHT, '@[54rem]:row-start-5 @[54rem]:mt-3')}>{undatedBand}</div>
        </RowList>
      )}
      </KeepRoom>
      {fold && listReady && !failed && (
        <ShowAll open={allShown} onToggle={() => setAllShown(v => !v)} total={fold.total} what="rows of the day" className="-mb-3 -ml-3 mt-0.5" />
      )}
    </div>
    </div>
  )
}


/** A part that sits in the Anytime column from a 54rem card. */
const RIGHT = 'min-w-0 @[54rem]:col-start-2'

// The iPhone filter's dropdown (Headless UI's Listbox) loads on its own, only once there are iPhone calendars to pick
// from: Daily's first download stays in its budget (verify-bundle-budget).
const ImportFilterPicker = lazyPart('import-filter', () => import('../../calendar/imports/ImportFilterPicker').then(m => m.ImportFilterPicker))

/**
 * The list's room before a day has ever loaded on this device (rem), by column count: about an empty day's (on a
 * phone its three quick-add chips take two rows; on a wide card the list's old 136px loading height). A skeleton
 * sized for a busy day pulls a light day's page up as far as a short one pushes a busy day's down, so only the
 * day's own last height is better than this.
 */
const ROOM_DEFAULT_REM: Record<1 | 2, number> = { 1: 9.75, 2: 8.5 }
/** A task row with its meta line and the room to the next one: 62 + 4px, on a phone 46px (drawn 40 + 6). */
const ROW_REM = 3.875
const ROW_GAP_REM = 0.25
const PHONE_ROW_REM = 2.5
const PHONE_GAP_REM = 0.375

/** `kind`: 'phone' (its lower rows), 'fold' (Home's folded today), else none. */
const roomKey = (day: string, cols: number, kind: string) => `dayList${kind}:${day}:${cols}`
const todayRoomKey = (cols: number, kind: string) => `dayList${kind}:today:${cols}`
const nextKey = (day: string, kind: string) => `dayNext${kind}:${day}`

/** The room the list keeps while it loads (KeepRoom's own lookup), for the loading copy's rows. */
function listRoom(ids: readonly string[], cols: 1 | 2): number {
  for (const id of ids) {
    const v = rememberedLayout(id)
    if (typeof v === 'number') return v
  }
  return ROOM_DEFAULT_REM[cols]
}

/** Whether today's "Next:" line showed when this day (else the last today) last loaded. */
function rememberedNext(day: string, kind: string): boolean {
  const own = rememberedLayout(nextKey(day, kind))
  return typeof own === 'boolean' ? own : rememberedLayout(nextKey('today', kind)) === true
}

function rememberNext(day: string, next: boolean, kind: string) {
  rememberLayout(nextKey(day, kind), next)
  rememberLayout(nextKey('today', kind), next)
}

/**
 * The loading copy of the list: task rows (the loaded rows' height) filling the room the list keeps, in the loaded
 * list's columns (two from a 54rem card).
 */
function ListSkeleton({ rem, phone }: { rem: number; phone: boolean }) {
  const [row, gap] = phone ? [PHONE_ROW_REM, PHONE_GAP_REM] : [ROW_REM, ROW_GAP_REM]
  const rows = Math.max(1, Math.floor((rem + gap) / (row + gap)))
  return (
    <div aria-hidden className="grid grid-cols-1 items-start @[54rem]:grid-cols-2 @[54rem]:gap-x-6 @[72rem]:grid-cols-[minmax(0,38rem)_minmax(0,34rem)]">
      {[0, 1].map(col => (
        <div key={col} className={cx('min-w-0 flex-col', phone ? 'gap-1.5' : 'gap-1', col === 0 ? 'flex' : 'hidden @[54rem]:flex')}>
          {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={phone ? 'h-10' : 'h-[3.875rem]'} rounded="rounded-row" />)}
        </div>
      ))}
    </div>
  )
}

/** One part of the list. An empty part keeps its heading (with `empty`) only
 *  where it is a column of its own (54rem); in the one list it leaves no line. */
function Group({ label, note, empty, count, className, children }: {
  label: string; note?: string; empty?: string; count: number; className?: string; children: ReactNode
}) {
  const phone = useBreakpoint() === 'phone'
  return (
    <section className={cx('min-w-0', count === 0 && 'hidden @[54rem]:block', className)} aria-label={label}>
      <p className={cx('flex items-baseline gap-1.5', phone ? 'mb-0.5' : 'mb-1 px-1')}>
        <span className="section-label">{label}</span>
        {note && <span className="text-micro tabular-nums text-fg-muted">· {note}</span>}
      </p>
      {count > 0 ? children : empty && (
        <p className="hidden items-center gap-2 px-1 py-2 text-meta text-fg-muted @[54rem]:flex">
          <ToneDot tone="neutral" /> {empty}
        </p>
      )}
    </section>
  )
}
