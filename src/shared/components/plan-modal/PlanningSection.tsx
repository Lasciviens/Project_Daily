// ─────────────────────────────────────────────────────────────────────────────
//  The item screen's Planning group — the app's own fields, under Apple's
//  headers: Priority, Area, Labels (a task's) — the Category is the title
//  card's since 27.11.2026 (DetailsSection.tsx) — and the Deadline (owner's point 9): a date, then optionally a time
//  and "Do it between" (the window that opens on its first day and closes on
//  the deadline — tasks.start_date, 069; a season sets both ends). An edit of
//  a task adds Waiting for and Parent, and a done task its Done on (TaskRows.tsx: each its own action).
// ─────────────────────────────────────────────────────────────────────────────

import { SegmentedControl, Switch } from '../../ui'
import { formatDate } from '../../utils/dateFormat'
import { seasonWindows } from '../windowChips'
import { FieldMark } from './FieldMark'
import { DatePill, Row } from './ItemRows'
import { LabelsRow } from './LabelsRow'
import { DoneOnRow, MoveToTodayRow, ParentRow, WaitingRow } from './TaskRows'
import { choiceClass } from './fieldStyles'
import { displayDate, isTaskFieldHidden } from './planModal.config'
import { DOMAIN_LABEL } from '../../../features/todo/domainColors'
import { PRIORITY_LABEL } from '../../../features/todo/taskTones'
import type { TaskDomain, TaskPriority } from '../../../features/todo/types'
import type { PlanForm } from './planForm'
import type { PanelKey } from './TimeSection'
import type { FieldGoes, ScreenField } from './itemScreenRules'
import type { PlanModalConfig } from './planModal.types'

const PRIORITIES = (['low', 'medium', 'high'] as const).map(value => ({ value, label: PRIORITY_LABEL[value] }))
const DOMAINS = (['personal', 'work', 'media'] as const).map(value => ({ value, label: DOMAIN_LABEL[value] }))

export function PlanningSection({ form, patch, open, toggle, config, today, showLabels, goes, taskId }: {
  form: PlanForm
  patch: (p: Partial<PlanForm>) => void
  open: PanelKey | null
  toggle: (k: PanelKey | null) => void
  config?: PlanModalConfig
  today: string
  showLabels: boolean
  goes: (f: ScreenField) => FieldGoes
  /** An edit of a task (not a repeat's rule): its Waiting for and Parent rows (step 3), and a done task's Done on. */
  taskId?: string | null
}) {
  const hide = (f: Parameters<typeof isTaskFieldHidden>[0]) => isTaskFieldHidden(f, config)
  const own = <FieldMark goes={goes('own')} />
  return (
    <>
      {!hide('priority') && (
        <Row label="Priority" mark={own}>
          <SegmentedControl<TaskPriority> size="xs" options={PRIORITIES} value={form.priority} onChange={priority => patch({ priority })} />
        </Row>
      )}
      {!hide('domain') && (
        <Row label="Area" mark={own}>
          <SegmentedControl<TaskDomain> size="xs" options={DOMAINS} value={form.domain} onChange={domain => patch({ domain })} />
        </Row>
      )}
      {showLabels && <LabelsRow value={form.labels} onChange={labels => patch({ labels, labelsTouched: true })} mark={own} />}
      {!hide('dueDate') && <DeadlineRows form={form} patch={patch} config={config} today={today} goes={goes} />}
      {taskId && (
        <>
          <MoveToTodayRow taskId={taskId} form={form} patch={patch} today={today} mark={<FieldMark goes={goes('time')} />} />
          <DoneOnRow taskId={taskId} today={today} mark={own} />
          <WaitingRow taskId={taskId} open={open} toggle={toggle} mark={own} />
          <ParentRow taskId={taskId} open={open} toggle={toggle} mark={<FieldMark goes={goes('list')} />} />
        </>
      )}
    </>
  )
}

/** Deadline → its time → Do it between. */
function DeadlineRows({ form, patch, config, today, goes }: {
  form: PlanForm
  patch: (p: Partial<PlanForm>) => void
  config?: PlanModalConfig
  today: string
  goes: (f: ScreenField) => FieldGoes
}) {
  const due = form.deadlineDate
  const showTime = !isTaskFieldHidden('dueTime', config)
  const showWindow = !isTaskFieldHidden('startDate', config)
  const windows = seasonWindows(today)
  const season = windows.find(w => w.start === form.startDate && w.end === due)
  return (
    <>
      <Row label="Deadline" mark={<FieldMark goes={goes('deadline')} />}>
        <DatePill wide optional label={due ? `Deadline ${displayDate(due)} — change it` : 'Deadline: none — pick a day'} value={{ date: due, time: '' }}
          onChange={v => patch(v.date ? { deadlineDate: v.date } : { deadlineDate: '', deadlineTime: '', startDate: '' })}>
          {v => (v.date ? displayDate(v.date) : 'None')}
        </DatePill>
      </Row>
      {due && showTime && (
        <Row label="Deadline time" mark={<FieldMark goes={goes('own')} />}>
          {form.deadlineTime && (
            <DatePill parts="time" label={`Deadline at ${form.deadlineTime} — change the time`} value={{ date: '', time: form.deadlineTime }} onChange={v => patch({ deadlineTime: v.time })}>{v => v.time}</DatePill>
          )}
          <Switch size="sm" label="Deadline time" on={!!form.deadlineTime}
            onChange={on => patch({ deadlineTime: on ? '17:00' : '' })} />
        </Row>
      )}
      {due && showWindow && (
        <Row label="Do it between" mark={<FieldMark goes={goes('own')} />}>
          <DatePill wide optional label="Do it between: the earliest day to start" value={{ date: form.startDate, time: '' }} max={due} onChange={v => patch({ startDate: v.date })}
            extra={close => windows.map(w => (
              <button key={w.label} type="button" aria-pressed={season?.label === w.label} onClick={() => { patch({ startDate: w.start, deadlineDate: w.end }); close() }}
                className={choiceClass(season?.label === w.label, undefined, 'sm')}>
                {w.label}
              </button>
            ))}>
            {v => (v.date ? `From ${formatDate(v.date)}` : 'Any time before')}
          </DatePill>
        </Row>
      )}
    </>
  )
}
