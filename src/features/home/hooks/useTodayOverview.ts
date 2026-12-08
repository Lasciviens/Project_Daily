import { useMemo } from 'react'
import { useDayTasks } from '../../todo/hooks/useTodos'
import { useTimeBlocks, useTrainingBlocks, useScheduleBlocks, useTrainingDayTasks } from '../../daily/hooks/useSchedule'
import { aheadOnDay, buildDaySchedule, plannedMinutes } from '../../daily/daySchedule'
import { dayRowCounts, repeatDayKeys, repeatsToDoOn } from '../../daily/dayItems'
import { countTasks, type TaskCounts } from '../../todo/taskRules'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { mondayOfStr, shiftDateStr, todayStr } from '../../../shared/utils/dateUtils'
import { useNow } from './useNow'
import { pickNextTrainingSession, type NextTrainingSession } from '../../training/trainingPlanModel'
import { useTrainingWeek } from '../../training/hooks/useTrainingWeek'
import { weekNextSession } from '../../training/hooks/useNextTrainingSession'
import { NEXT_SESSION_LOOKAHEAD_DAYS } from '../../training/hooks/useTrainingSessions'
import type { ScheduleBlock } from '../../daily/types'

// ─────────────────────────────────────────────────────────────────────────────
//  One source for "what does a day look like": its task counts (the one day
//  list, taskRules.dayTasks), what's next and how much time it holds (the one
//  day schedule, daily/daySchedule) and the next training session. The Home
//  hero and Daily's rail read this; Daily's agenda builds the same schedule.
// ─────────────────────────────────────────────────────────────────────────────

export interface NextUpItem {
  /** Unique on the day (a weekly plan can show twice: yesterday's tail and today's). */
  key: string
  kind: 'block' | 'recurring'
  /** Real time_blocks / schedule_blocks id (edit routing). */
  id: string
  title: string
  startHour: number
  endHour: number
  /** Already started, not yet over (only meaningful for today). */
  inProgress: boolean
  /** 'HH:mm' of the start on the viewed day. */
  startLabel: string
  taskId?: string | null
  /** The block's / template's own category ('training' opens the session
   *  popup, like Daily's agenda). */
  category?: string | null
  /** The day this occurrence starts on (the day before for the tail of one
   *  that crossed midnight) — a recurring occurrence's identity. */
  planDate?: string
}

/** The ONE next-training definition (trainingPlanModel.pickNextTrainingSession),
 *  shared with the Training banner and Daily. */
export type NextTrainingItem = NextTrainingSession

export interface TodayOverview {
  tasks: TaskCounts
  nextUp: NextUpItem | null
  /** Everything left on the viewed day's schedule, in order (in-progress first). */
  upcoming: NextUpItem[]
  /** Minutes the day's schedule holds (every timed item, its own portion). */
  plannedMinutes: number
  nextTraining: NextTrainingItem | null
  isLoading: boolean
  /** The schedule's own reads (the day's slots and plans) failed: what's next is unknown, never "nothing". */
  scheduleError: boolean
  /** Reads the schedule's failed reads again. */
  refetchSchedule: () => void
  /** A failed schedule read is being tried again. */
  scheduleRetrying: boolean
}

const hourLabel = (h: number) => {
  const whole = Math.floor(h)
  const min = Math.round((h - whole) * 60)
  return `${String(whole + Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

/**
 * The training read behind a day's "next session": today's runs from today
 * (the same read as Training's banner and plan), any other day's covers its
 * whole week and the lookahead after it, so picking days in a week reads it
 * once (owner, 16.10.2026: "why is it so slow to change date?").
 * pickNextTrainingSession ignores the rows before the day.
 */
export function trainingRangeFor(date: string, today: string): { from: string; to: string } {
  if (date === today) return { from: date, to: shiftDateStr(date, NEXT_SESSION_LOOKAHEAD_DAYS) }
  const monday = mondayOfStr(date)
  return { from: monday, to: shiftDateStr(monday, 6 + NEXT_SESSION_LOOKAHEAD_DAYS) }
}

export function useTodayOverview(date: string = todayStr()): TodayOverview {
  const prevDay = shiftDateStr(date, -1)
  const training = trainingRangeFor(date, todayStr())

  const dayTasks = useDayTasks(date)
  const blocksQ = useTimeBlocks(date)
  const prevBlocksQ = useTimeBlocks(prevDay)
  const templatesQ = useScheduleBlocks()
  const trainingQ = useTrainingBlocks(training.from, training.to)
  const trainingDaysQ = useTrainingDayTasks(training.from, training.to)
  const week = useTrainingWeek()
  // D8: an unticked iPhone calendar's items are left out of the overview — its counts and what's next — in the view
  // only (the reads stay as they are: NEVER_HIDES).
  const hidden = useHiddenImport()
  // The clock ticks on today, so "Now" / "Next up" move on without a refetch.
  const nowMs = useNow(date === todayStr(), 60_000)
  // A failed read with nothing cached: the schedule is unknown.
  const blocksFailed = blocksQ.isError && blocksQ.data === undefined
  const prevFailed = prevBlocksQ.isError && prevBlocksQ.data === undefined
  const templatesFailed = templatesQ.isError && templatesQ.data === undefined
  const { refetch: refetchBlocks } = blocksQ
  const { refetch: refetchPrev } = prevBlocksQ
  const { refetch: refetchTemplates } = templatesQ
  const scheduleRetrying = (blocksFailed && blocksQ.isFetching) || (prevFailed && prevBlocksQ.isFetching) || (templatesFailed && templatesQ.isFetching)

  return useMemo(() => {
    const isToday = date === todayStr()
    const now = new Date(nowMs)
    const nowHour = now.getHours() + now.getMinutes() / 60

    const templates: ScheduleBlock[] = templatesQ.data ?? []
    // A repeat's day that is a task (156) carries its state: a ticked one is never "next".
    const shown = <T extends { id: string; schedule_block_id?: string | null }>(ts: readonly T[]) =>
      ts.filter(t => !hidden({ taskId: t.id, scheduleBlockId: t.schedule_block_id }))
    const open = shown(dayTasks.open), done = shown(dayTasks.done), cancelled = shown(dayTasks.cancelled)
    const anyHidden = open.length + done.length + cancelled.length !== dayTasks.open.length + dayTasks.done.length + dayTasks.cancelled.length
    const counts = anyHidden ? countTasks([...open, ...done, ...cancelled], date, todayStr()) : dayTasks.counts
    const withRepeatDays = [...dayTasks.repeatDays, ...dayTasks.open, ...dayTasks.done, ...dayTasks.cancelled]
    const items = buildDaySchedule({
      date, blocks: blocksQ.data ?? [], prevBlocks: prevBlocksQ.data ?? [], templates,
      dayTasks: withRepeatDays,
    }).filter(i => !hidden({
      taskId: i.taskId, blockId: i.kind === 'block' ? i.canonicalId : null,
      scheduleBlockId: i.kind === 'recurring' ? i.canonicalId : i.block?.schedule_block_id ?? null,
    }))
    const upcoming: NextUpItem[] = aheadOnDay(items, isToday, nowHour).map(i => ({
      key: i.id, kind: i.kind, id: i.canonicalId, title: i.title, startHour: i.startHour, endHour: i.endHour,
      inProgress: i.inProgress, startLabel: hourLabel(i.startHour), taskId: i.taskId,
      category: i.block?.category ?? i.template?.category ?? null, planDate: i.planDate,
    }))

    // Next training: today, this week's first session still to do (useNextTrainingSession's rule:
    // sessionState.planWeek); while the week loads, another day, or a week with none, one-off training blocks plus
    // recurring training templates from the viewed day on — the same pure rule. The card never waits for the week.
    const trainingTemplates = templates.filter(t => t.category === 'training')
    const trainingDays = trainingDaysQ.data ?? []
    const fromWeek = isToday ? weekNextSession(week.week, week.planOf) : null
    const nextTraining = fromWeek ?? pickNextTrainingSession({
      blocks:        trainingQ.data ?? [],
      templates:     trainingTemplates,
      dayTasks:      trainingDays,
      today:         date,
      lookaheadDays: NEXT_SESSION_LOOKAHEAD_DAYS,
    })

    return {
      // The Day plan's own counts: a repeat's day still to do is open there too.
      tasks: { ...counts, ...dayRowCounts(counts, repeatsToDoOn(templates, date, todayStr(), repeatDayKeys(withRepeatDays))) },
      nextUp: upcoming[0] ?? null,
      upcoming,
      plannedMinutes: plannedMinutes(items),
      nextTraining,
      // Every read waits here, so a day appears once and complete.
      isLoading: dayTasks.isLoading || blocksQ.isLoading || templatesQ.isLoading
        || prevBlocksQ.isLoading || trainingQ.isLoading || trainingDaysQ.isLoading,
      scheduleError: blocksFailed || prevFailed || templatesFailed,
      refetchSchedule: () => {
        if (blocksFailed) void refetchBlocks()
        if (prevFailed) void refetchPrev()
        if (templatesFailed) void refetchTemplates()
      },
      scheduleRetrying,
    }
  }, [date, nowMs, dayTasks.repeatDays, dayTasks.open, dayTasks.done, dayTasks.cancelled, dayTasks.counts, dayTasks.isLoading, blocksQ.data, blocksQ.isLoading, prevBlocksQ.data, prevBlocksQ.isLoading, templatesQ.data, templatesQ.isLoading, hidden, trainingQ.data, trainingQ.isLoading, trainingDaysQ.data, trainingDaysQ.isLoading, week.week, week.planOf,
    blocksFailed, prevFailed, templatesFailed, refetchBlocks, refetchPrev, refetchTemplates, scheduleRetrying])
}
