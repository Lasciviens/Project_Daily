// ─────────────────────────────────────────────────────────────────────────────
//  End Repeat (migration 193), under Repeat on the item screen: Never, On a day
//  (the last day it may happen, included) or After N times (1–999, counted as
//  the database counts it — recurrence.countEndDay), picked in the shared field
//  list (FieldSelect), an end's value in the same row (the last day's pill, the
//  times' − and +); under it the next dates and the last one (Repeat's own
//  panel then leaves them out: said once), or why the end
//  can't be saved (planForm.repeatEndIssue — the save refuses the same).
// ─────────────────────────────────────────────────────────────────────────────

import type { ReactNode } from 'react'
import { MetaLine } from '../../ui'
import { Stepper } from '../../ui/Stepper'
import { formatDate } from '../../utils/dateFormat'
import { MAX_REPEAT_COUNT } from '../../../features/daily/recurrence'
import { repeatEndLabel } from '../../../features/items/itemCalendarFields'
import type { RepeatEnd } from '../../../features/items/itemTypes'
import { DatePill, NoteRow, SelectRow } from './ItemRows'
import { endRepeatDefaults } from './itemScreenRules'
import { displayDate, repeatPreview, repeatRowFromForm, repeatStart, type RepeatFormFields } from './planModal.config'

type EndKind = 'never' | 'until' | 'count'
const END_KINDS: { value: EndKind; label: string; hint?: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'until', label: 'On a day', hint: 'The last day it happens' },
  { value: 'count', label: 'After a number of times' },
]

/**
 * End Repeat, one row: its kind in the shared field list (Never / On a day / After a number of times, as Apple's), and
 * an end's value beside it in the same row — the last day as a date pill (the date picker), or the times
 * with − and +. Under it, an end's next dates and its last one, or why it can't be saved.
 */
export function EndRepeatRows({ form, end, start, today, exceptDates, problem, onChange, mark }: {
  form: RepeatFormFields
  end: RepeatEnd | null
  /** The day the repeat counts from (the screen's day; repeatStart moves it to the rule's first real day). */
  start: string
  today: string
  exceptDates?: readonly string[]
  /** Why this end can't be saved (planForm.repeatEndIssue), or null. */
  problem: string | null
  onChange: (end: RepeatEnd | null) => void
  mark?: ReactNode
}) {
  const until = end && 'until' in end ? end.until : null
  const count = end && 'count' in end ? end.count : null
  const row = repeatRowFromForm(form)
  const from = repeatStart(row, start)
  // The tenth time from today (a saved repeat's past is never cut off by a default); the two choices agree.
  const first = () => endRepeatDefaults({ ...row, effective_from: from, except_dates: exceptDates }, today)
  const kind: EndKind = until !== null ? 'until' : count !== null ? 'count' : 'never'
  const preview = end ? repeatPreview(form, start, today, exceptDates, end) : null
  const pick = (k: EndKind) => {
    if (k === kind) return
    if (k === 'never') { onChange(null); return }
    if (k === 'until') { onChange({ until: first().until }); return }
    onChange({ count: first().count })
  }
  return (
    <>
      <SelectRow<EndKind> label="End Repeat" mark={mark} value={kind} options={END_KINDS} onChange={pick} tone={problem ? 'danger' : undefined}
        // An end's value is in the row (the pill, the count): its kind's words would only say it again.
        shown={kind === 'never' ? undefined : null} spoken={repeatEndLabel(end)}
        after={until !== null ? (
          <DatePill wide live label={`Last day ${formatDate(until)} — change it`} value={{ date: until, time: '' }} min={from} onChange={v => onChange({ until: v.date })} bad={!!problem}>
            {v => displayDate(v.date)}
          </DatePill>
        ) : count !== null ? <Stepper inRow raw label="Times" invalid={!!problem} value={count} min={1} max={MAX_REPEAT_COUNT} unit={count === 1 ? 'time' : 'times'} onChange={n => onChange({ count: n ?? 0 })} /> : undefined} />
      {problem ? <NoteRow tone="danger">{problem}</NoteRow> : preview && (
        <NoteRow>
          <MetaLine as="span" items={[
            preview.next.length ? `Next ${preview.next.map(d => formatDate(d)).join(', ')}` : 'No date ahead',
            ...(preview.last ? [`Last ${formatDate(preview.last)}`] : []),
          ]} />
        </NoteRow>
      )}
    </>
  )
}
