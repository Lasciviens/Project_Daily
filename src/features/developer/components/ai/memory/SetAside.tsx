import { useState } from 'react'
import { ShieldOff } from 'lucide-react'
import { Button } from '../../../../../shared/ui'
import { DateInput } from '../../../../../shared/components/DateInput'
import { useQuarantineLearning } from '../../../../ai/claude/hooks/useLearn'
import { SET_ASIDE_LABEL, SET_ASIDE_SOURCES, type SetAsideSource } from '../../../../ai/claude/learnRules'
import { Select } from '../../../../../shared/components/Select'
import { Fold } from '../aiBits'

// "Set aside what was learned": everything from one source (a note's, or a case's: typed by you, or read text you only
// confirmed), or everything learned on or after a day. Notes wait again, cases are set aside, rules wait again. Nothing is
// deleted, and "N set aside · Undo" puts each one back.

export function SetAside() {
  const q = useQuarantineLearning()
  const [source, setSource] = useState<SetAsideSource | ''>('weekly_batch')
  const [after, setAfter] = useState('')
  return (
    <Fold className="card p-4 sm:p-5" title={<span className="flex items-center gap-1.5 text-body text-fg"><ShieldOff aria-hidden className="h-4 w-4" />Set aside what was learned</span>}>
      <p className="mt-1 text-meta text-fg-muted">Notes wait for you again, cases are set aside, rules wait again. Nothing is deleted, and Undo puts each one back.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-col"><span className="field-label">From</span>
          <Select className="select max-w-md" value={source} onChange={e => setSource(e.target.value as SetAsideSource | '')}>
            <option value="">any source</option>
            {SET_ASIDE_SOURCES.map(s => <option key={s} value={s}>{SET_ASIDE_LABEL[s]}</option>)}
          </Select>
        </label>
        <label className="flex flex-col"><span className="field-label">Learned on or after</span>
          <DateInput optional value={after} onChange={setAfter} />
        </label>
        <Button size="sm" variant="danger" loading={q.isPending} disabled={!source && !after}
          onClick={() => q.mutate({ source: source || null, after: after ? new Date(`${after}T00:00:00`).toISOString() : null })}>Set aside</Button>
      </div>
    </Fold>
  )
}
