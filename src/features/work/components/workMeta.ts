import type { Task } from '../../todo/types'
import type { Tone } from '../../../shared/ui'
import { STATUS_TONE } from '../../todo/taskTones'

// Shared status/priority metadata + task helpers for the Work views
// (board, list, focus strip, header stats all read from here). Colours come
// from the task tone maps — Work never picks a colour of its own.

export type BoardStatus = 'open' | 'in_progress' | 'waiting' | 'done'

export interface StatusMeta {
  id:    BoardStatus
  label: string
  tone:  Tone
}

export const BOARD_COLUMNS: StatusMeta[] = [
  { id: 'open',        label: 'To-do',       tone: STATUS_TONE.open },
  { id: 'in_progress', label: 'In progress', tone: STATUS_TONE.in_progress },
  { id: 'waiting',     label: 'Waiting',     tone: STATUS_TONE.waiting },
  { id: 'done',        label: 'Done today',  tone: STATUS_TONE.done },
]

export const OVERDUE_TONE: Tone = 'danger'

const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

export function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const pa = PRIORITY_ORDER[a.priority] ?? 1
    const pb = PRIORITY_ORDER[b.priority] ?? 1
    if (pa !== pb) return pa - pb
    return (a.sort_order ?? 0) - (b.sort_order ?? 0)
  })
}

/** Rows placed as they stood before a tick of a moment ago (WorkPage's `placed`), drawn as the real tasks. */
export function asReal(placed: readonly Task[], tasks: readonly Task[]): Task[] {
  const real = new Map(tasks.map(t => [t.id, t]))
  return placed.map(t => real.get(t.id) ?? t)
}

// Matches a task against the header search box (title + description).
export function matchesSearch(task: Task, q: string): boolean {
  if (!q) return true
  const needle = q.toLowerCase()
  return task.title.toLowerCase().includes(needle) ||
    (task.description ?? '').toLowerCase().includes(needle)
}
