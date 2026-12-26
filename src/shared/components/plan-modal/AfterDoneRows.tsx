// Repeat → After done (256): every N days, weeks or months after it was last done — under the Repeat row, as Custom's rule is.
// It has no days known ahead, so there is no End Repeat and no list of dates: one line says when it was last done and when a
// tick today would bring it back. A closed item shows its rule and the day it is back on, and changes nothing.
import { MetaLine, Truncate } from '../../ui'
import { formatDate } from '../../utils/dateFormat'
import { LINE, Row } from './ItemRows'
import { SelectChip } from './SelectChip'
import { cx } from '../../ui'
import { REPEAT_UNIT_OPTIONS } from './planModal.config'
import { afterProblem, type AfterForm } from './planForm'
import { AFTER_DONE_MAX, afterDoneOf, afterDoneText, backOnDay } from '../../../features/todo/afterDone'
import { useAfterDonePair } from '../../../features/todo/hooks/useAfterDonePair'

const ruleOf = (a: AfterForm) => afterDoneOf(Number(a.every), a.unit)
/** The Repeat row's words for it: "4 weeks after done". */
export function afterWords(a: AfterForm): string {
  const rule = ruleOf(a)
  return rule ? afterDoneText(rule) : 'After done'
}

export function AfterDoneRows({ after, today, taskId, onChange }: {
  after: AfterForm
  today: string
  /** An edit: the task whose last time is read. */
  taskId?: string | null
  onChange: (after: AfterForm) => void
}) {
  const { lastDone } = useAfterDonePair(taskId)
  const problem = afterProblem({ after })
  const rule = ruleOf(after)
  return (
    <div role="group" aria-label="Repeat: after done" className={cx(LINE, 'flex flex-col gap-2 px-3.5 pb-3 pt-2')}>
      <div className="flex items-center gap-1.5">
        <input type="number" inputMode="numeric" min={1} max={AFTER_DONE_MAX} value={after.every} aria-label="How many days, weeks or months after it was done"
          onChange={e => onChange({ ...after, every: e.target.value })} className="input input-sm w-14 text-center tabular-nums" />
        <SelectChip label="Unit" value={after.unit} onChange={unit => onChange({ ...after, unit })}
          options={REPEAT_UNIT_OPTIONS.map(u => ({ value: u.value, label: Number(after.every) === 1 ? u.one : u.many }))} />
        <span className="text-body text-fg-2">after done</span>
      </div>
      {problem ? <p className="text-meta text-danger">{problem}</p> : rule && (
        <MetaLine className="text-meta text-fg-muted" items={[
          ...(lastDone ? [`Last done ${formatDate(lastDone)}`] : []),
          `Done today, back on ${formatDate(backOnDay(today, rule))}`,
        ]} />
      )}
    </div>
  )
}

/** A closed item's rule: what it was, and the day it is back on. */
export function AfterDoneClosedRow({ after, taskId }: { after: AfterForm; taskId?: string | null }) {
  const { backOn } = useAfterDonePair(taskId)
  return (
    <Row label="Repeat">
      <Truncate className="min-w-0 text-fg-muted">{backOn ? `Back on ${formatDate(backOn)}` : afterWords(after)}</Truncate>
    </Row>
  )
}
