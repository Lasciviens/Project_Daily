// THE schedule of one day — what is on it, what is next and how much time it
// holds. Pure (type imports + the pure projection helpers), checked by
// scripts/verify-task-model.cjs.
//
// Three places used to answer "what's next" on their own (owner, 12.10.2026):
// Daily's agenda (the first row starting after now — a block whose task was
// already done included), Daily's rail (one-off blocks only, from now on, no
// weekly plans, a block under way dropped) and Home (all
// three kinds, a block under way first, a closed task's block left out). The
// rail and the agenda also summed "planned" time differently. Every surface
// now builds the day with buildDaySchedule and asks aheadOnDay / plannedMinutes.

import { projectOneOffBlocksForDay, projectRecurringBlocksForDay, projectSpansForDay } from './components/dayAgendaProjection'
import type { ScheduleBlock, TimeBlock } from './types'
import type { Task } from '../todo/types'

export interface DayItem {
  /** Unique on this day (the tail of yesterday's block has its own). */
  id:          string
  /** The real time_blocks / schedule_blocks id. */
  canonicalId: string
  kind:        'block' | 'recurring'
  title:       string
  /** Hours on this day, clipped to [0, 24); -1 for no time (a block without a start). */
  startHour:   number
  endHour:     number
  /** The tail of something that started the day before. */
  spillover:   boolean
  /** The day this occurrence starts on — a recurring occurrence's identity. */
  planDate:    string
  /** The slot's task; for a repeat's day, its day's task (156) when it has one. */
  taskId:      string | null
  /** Its task is done or cancelled: over, never "next" (it stays on the agenda). */
  closed:      boolean
  /** Holds time: false for a time with no length ("at 14:00", 155) — it is
   *  never planned time and never overlaps. */
  busy:        boolean
  block?:      TimeBlock
  template?:   ScheduleBlock
}

function shiftDay(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const closedStatus = (s: TimeBlock['task_status']) => s === 'done' || s === 'cancelled'

/** Every item on `date`: one-off blocks (and yesterday's tails) and weekly plans (Google Calendar's own events
 *  went with Google Calendar, 25.11.2026: only the app's rows show). `dayTasks`: the
 *  day's tasks — a repeat's day that is a task (156, made on its day) takes
 *  its id and its state, so a ticked one is never "next". */
export function buildDaySchedule(input: {
  date:       string
  blocks:     readonly TimeBlock[]
  prevBlocks: readonly TimeBlock[]
  templates:  readonly ScheduleBlock[]
  dayTasks?:  readonly Pick<Task, 'id' | 'status' | 'schedule_block_id' | 'occurrence_date'>[]
  /** Slots over several days (an iPhone calendar's, 220, D9) that started before `date` and cover it
   *  (scheduleApi.fetchSpanBlocks): shown on each day they cover — a read that only adds rows. */
  spans?:     readonly TimeBlock[]
}): DayItem[] {
  const { date, blocks, prevBlocks, templates } = input
  const prevDay = shiftDay(date, -1)
  const items: DayItem[] = []

  const templateById = new Map(templates.map(t => [t.id, t]))
  const dayTask = new Map((input.dayTasks ?? [])
    .filter(t => t.schedule_block_id && t.occurrence_date)
    .map(t => [`${t.schedule_block_id}:${t.occurrence_date}`, t]))
  for (const p of projectRecurringBlocksForDay(date, templates)) {
    const t = templateById.get(p.canonicalId)
    const planDate = p.spillover ? prevDay : date
    const task = dayTask.get(`${p.canonicalId}:${planDate}`)
    items.push({
      id: p.id, canonicalId: p.canonicalId, kind: 'recurring', title: p.title,
      startHour: p.startHour, endHour: p.endHour, spillover: p.spillover,
      planDate, taskId: task?.id ?? null, closed: closedStatus(task?.status),
      // A repeat with a time and no length (busy false, 155) blocks no time: never planned, never an overlap.
      busy: !!t?.start_time && !!t.end_time && t.busy !== false, template: t,
    })
  }

  const spans = input.spans ?? []
  const blockById = new Map([...spans, ...prevBlocks, ...blocks].map(b => [b.id, b]))
  const seen = new Set<string>()
  const projected = [...projectOneOffBlocksForDay([...blocks], [...prevBlocks]), ...projectSpansForDay(date, spans.map(b => ({ ...b, end_date: b.end_date ?? null })))]
  for (const p of projected) {
    if (seen.has(p.id)) continue
    seen.add(p.id)
    const b = blockById.get(p.canonicalId)
    items.push({
      id: p.id, canonicalId: p.canonicalId, kind: 'block', title: p.title,
      startHour: p.startHour, endHour: p.endHour, spillover: p.spillover,
      planDate: b?.date ?? date, taskId: p.taskId ?? null, closed: closedStatus(b?.task_status),
      busy: !!b?.start_time && b.busy !== false, block: b,
    })
  }

  return items
}

/** Items with a time, in start order. */
export function timedItems<T extends Pick<DayItem, 'startHour'>>(items: readonly T[]): T[] {
  return items.filter(i => i.startHour >= 0).sort((a, b) => a.startHour - b.startHour)
}

/** Minutes the day holds — every timed item that blocks time, its own day's
 *  portion only (a time with no length holds none). */
export function plannedMinutes(items: readonly (Pick<DayItem, 'startHour' | 'endHour'> & { busy?: boolean })[]): number {
  return Math.round(timedItems(items).filter(i => i.busy !== false).reduce((s, i) => s + Math.max(0, (i.endHour - i.startHour) * 60), 0))
}

/**
 * What is still ahead: timed items not yet over (on today; every one on
 * another day), never one whose task is closed, in start order. The first is
 * "Next up" — "Now" while it is under way (`inProgress`).
 */
export function aheadOnDay<T extends Pick<DayItem, 'startHour' | 'endHour' | 'closed'>>(
  items: readonly T[], isToday: boolean, nowHour: number,
): (T & { inProgress: boolean })[] {
  return timedItems(items)
    .filter(i => !i.closed && (!isToday || i.endHour > nowHour))
    .map(i => ({ ...i, inProgress: isToday && i.startHour <= nowHour && i.endHour > nowHour }))
}
