import { useState } from 'react'
import { CircleHelp, Moon } from 'lucide-react'
import { DateInput } from '../../../shared/components/DateInput'
import { Rolling, Button, Card, CardHeader, DeleteButton, ShowAll, Truncate } from '../../../shared/ui'
import { useDecisionActions } from '../../todo/hooks/useNeedsDecision'
import type { DecisionRow } from '../../todo/needsDecision'
import { useTodayStr } from '../../../shared/hooks/useToday'

const FIRST = 3

/**
 * Tasks nobody has settled: a week or more late, or undated for 30+ days. Each
 * row answers in one tap — pick a day, Someday, Delete (asks, with Undo). It
 * only adds a card; every task still shows in its usual groups.
 */
export function NeedsDecisionCard({ rows }: { rows: DecisionRow[] }) {
  const act = useDecisionActions()
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, FIRST)
  const today = useTodayStr()
  return (
    <Card className="@container">
      <CardHeader icon={<CircleHelp />} title="Needs a decision" action={<span className="count-badge"><Rolling>{rows.length}</Rolling></span>} />
      <ul className="flex flex-col divide-y divide-line">
        {shown.map(({ task, text }) => (
          <li key={task.id} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0 @[30rem]:flex-row @[30rem]:items-center @[30rem]:gap-3">
            <button type="button" onClick={() => act.open(task)} className="flex min-w-0 flex-1 flex-col text-left">
              <Truncate as="span" className="text-body text-fg">{task.title}</Truncate>
              <span className="text-meta tabular-nums text-fg-muted">{text}</span>
            </button>
            {act.readOnly(task) ? (
              // A read-only iPhone calendar's event (IT021): its day and its delete are the iPhone's.
              <span className="shrink-0 text-meta text-fg-muted">Read-only · change it on the iPhone</span>
            ) : (
              <div className="flex shrink-0 items-center gap-2">
                <div className="w-[9.5rem]">
                  <DateInput value="" min={today} placeholder="Pick a day" aria-label={`Pick a day for ${task.title}`} disabled={act.busy}
                    onChange={d => { if (d) void act.pickDay(task, d) }} className="input input-sm h-8 w-full tabular-nums" />
                </div>
                <Button size="sm" icon={<Moon />} disabled={act.busy} onClick={() => void act.someday(task)}>Someday</Button>
                <DeleteButton label={`Delete ${task.title}`} className="ml-auto" disabled={act.busy} onClick={() => void act.remove(task)} />
              </div>
            )}
          </li>
        ))}
      </ul>
      {rows.length > FIRST && (
        <ShowAll open={all} onToggle={() => setAll(a => !a)} total={rows.length} what="tasks to decide" className="mt-2" />
      )}
    </Card>
  )
}
