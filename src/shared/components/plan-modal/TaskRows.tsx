// ─────────────────────────────────────────────────────────────────────────────
//  The item screen's task rows (step 3 of docs/features/item-screen-plan.md):
//  Waiting for, Parent and a done task's Done on, in Planning, on an edit of a
//  task (not a repeat's rule). They were their own sheets and a chip's inline field; each still
//  saves through its own one action, at once and with its own message — the
//  status through useTaskActions().setStatus (Work's columns and cards use
//  the same), the parent through ParentPicker's useSetParentTask (Google's
//  one-level rule lives there). They read the task live: the screen's own
//  copy is frozen when it opens, and these fields change outside its save.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, type ReactNode } from 'react'
import { Truncate } from '../../ui'
import { DateInput } from '../DateInput'
import { localDayOf } from '../../utils/dateUtils'
import { doneOnBounds } from '../../../features/todo/taskWrites'
import { useSubtasks, useTaskById } from '../../../features/todo/hooks/useTodos'
import { useTaskActions } from '../../../features/todo/hooks/useTaskActions'
import { ParentPicker } from '../../../features/todo/components/ParentPicker'
import { isOpenTask, isTrainingTask, movesToToday } from '../../../features/todo/taskRules'
import { movedFormToDay, type PlanForm } from './planForm'
import { Panel, Row, TapRow } from './ItemRows'
import { chipClass, typingHints } from './fieldStyles'
import type { PanelKey } from './TimeSection'

interface Opened {
  open: PanelKey | null
  toggle: (k: PanelKey | null) => void
}

/** Waiting for: an open task waits for someone or something (status 'waiting' + waiting_for), or doesn't. Not for a
 *  training session (its status is the session's) or a closed task. */
export function WaitingRow({ taskId, open, toggle, mark }: Opened & { taskId: string; mark?: ReactNode }) {
  const { data: task } = useTaskById(taskId)
  const act = useTaskActions()
  const [text, setText] = useState<string | null>(null)
  if (!task || isTrainingTask(task) || !isOpenTask(task)) return null
  const waiting = task.status === 'waiting'
  const shown = text ?? task.waiting_for ?? ''
  const commit = (on: boolean) => {
    // Not waiting clears who it waited for too, so the next wait starts empty.
    void act.setStatus(task, on ? 'waiting' : 'open', { waitingFor: on ? shown.trim() : '' }).then(() => { setText(null); toggle(null) })
  }
  return (
    <>
      <TapRow label="Waiting for" mark={mark} open={open === 'waiting'} onClick={() => toggle('waiting')}
        value={waiting ? <Truncate className="min-w-0">{task.waiting_for || 'Waiting'}</Truncate> : 'No'} />
      {open === 'waiting' && (
        <Panel label="Waiting for">
          <div className="flex flex-col gap-2">
            <input
              autoFocus value={shown} onChange={e => setText(e.target.value)} placeholder="Who or what? (optional)" aria-label="Waiting for" {...typingHints('waiting')}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(true) } }} maxLength={200}
              className="input-bare w-full border-b border-line py-1.5 text-lead"
            />
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => commit(true)} disabled={act.busy} className={chipClass('set')}>
                {waiting ? 'Save' : 'Waiting'}
              </button>
              {waiting && (
                <button type="button" onClick={() => commit(false)} disabled={act.busy} className={chipClass('remove')}>Not waiting</button>
              )}
            </div>
          </div>
        </Panel>
      )}
    </>
  )
}

/**
 * Overdue → Move to today (owner, 27.11.2026: every way in). Here it changes the form — the screen's own save moves
 * the item (its slot, the due following) — never a second save beside it: the screen's copy is frozen when it opens,
 * so a move written past it would be put back by the next autosave. Shown on an overdue one-off item
 * (taskRules.movesToToday) while the form still has its old day.
 */
export function MoveToTodayRow({ taskId, form, patch, today, mark }: {
  taskId: string; form: Pick<PlanForm, 'date' | 'deadlineDate'>; patch: (p: Partial<PlanForm>) => void; today: string; mark?: ReactNode
}) {
  const { data: task } = useTaskById(taskId)
  const moved = movedFormToDay(form, today)
  if (!task || !movesToToday(task, today) || Object.keys(moved).length === 0) return null
  return (
    <Row label="Overdue" mark={mark}>
      <button type="button" onClick={() => patch(moved)} title="To today: moves its day and its slot" className={chipClass('set')}>
        To today
      </button>
    </Row>
  )
}

/**
 * Done on (owner, 07.12.2026: "i just forgot to mark it done so it is wrong that it was done today" — the owner chose
 * "Today, change later"): a done task's day, changed here afterwards through useTaskActions().setDoneOn (it says
 * "Done on 01.12.2026 · Undo"). From the day the task was made to today, never a future day. Not for a training session
 * (done by its session or its Hevy workout). A movie or episode watch the tick wrote keeps its own date.
 */
export function DoneOnRow({ taskId, today, mark }: { taskId: string; today: string; mark?: ReactNode }) {
  const { data: task } = useTaskById(taskId)
  const act = useTaskActions()
  const day = localDayOf(task?.completed_at)
  if (!task || task.status !== 'done' || isTrainingTask(task) || !day) return null
  const { min, max } = doneOnBounds(task, today)
  return (
    <Row label="Done on" mark={mark}>
      <DateInput compact value={day} min={min} max={max} disabled={act.busy} aria-label="Done on"
        onChange={next => { if (next) void act.setDoneOn(task, next) }} className="input-bare w-28 text-right text-lead" />
    </Row>
  )
}

/** Parent: the task this one is a subtask of (one level, as Google Tasks allows), picked from the open tasks. */
export function ParentRow({ taskId, open, toggle, mark }: Opened & { taskId: string; mark?: ReactNode }) {
  const { data: task } = useTaskById(taskId)
  const { data: parent } = useTaskById(task?.parent_task_id)
  const { data: subtasks = [] } = useSubtasks(taskId)
  const [query, setQuery] = useState('')
  if (!task) return null
  const value = task.parent_task_id ? <Truncate className="min-w-0">{parent?.title ?? '…'}</Truncate> : 'None'
  return (
    <>
      <TapRow label="Parent" mark={mark} value={value} open={open === 'parent'} onClick={() => toggle('parent')} />
      {open === 'parent' && (
        <Panel label="Parent task">
          <ParentPicker task={task} hasSubtasks={subtasks.length > 0} query={query} onQuery={setQuery} onClose={() => toggle(null)} className="" />
        </Panel>
      )}
    </>
  )
}
