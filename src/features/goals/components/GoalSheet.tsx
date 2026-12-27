import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Select } from '../../../shared/components/Select'
import { Button, FormFooter } from '../../../shared/ui'
import { Stepper } from '../../../shared/ui/Stepper'
import { useDayTargets } from '../../daily/hooks/useDayTargets'
import { GOAL_KINDS, TITLE_MAX, goalName, kindsLeft, nextPlace, targetProblem, type GoalKind } from '../goalRules'
import { useCreateGoal, useDeleteGoal, useUpdateGoal } from '../hooks/useGoals'
import type { Goal } from '../types'

/**
 * A new goal of a year, or one to edit: what it counts, its target, and for an own goal its name and count. A weight's
 * target is Health's goal weight, read and saved through Health's own hook (useDayTargets): there is no second one.
 */
export function GoalSheet({ year, goals, goal, onClose }: { year: number; goals: Goal[]; goal?: Goal; onClose: () => void }) {
  const create = useCreateGoal()
  const update = useUpdateGoal()
  const del = useDeleteGoal()
  // A new weight goal says one result, its own ("Goal added"); an edited one is Health's save alone.
  const health = useDayTargets({ report: !!goal })
  const left = kindsLeft(goals)
  const [kind, setKind] = useState<GoalKind>(goal?.kind ?? left[0])
  const [title, setTitle] = useState(goal?.title ?? '')
  // null: not typed yet (a weight then shows Health's).
  const [typed, setTyped] = useState<number | null>(goal && goal.kind !== 'weight' ? goal.target : null)
  const [tally, setTally] = useState(goal?.tally ?? 0)
  const spec = GOAL_KINDS[kind]
  const healthKg = health.isLoaded ? health.targets.goalWeightKg : null
  const target = kind === 'weight' ? typed ?? healthKg : typed

  const saving = create.isPending || update.isPending || health.isSaving
  const close = useGuardedClose(useDirty([goal ? null : kind, title, typed, tally]) && !saving, onClose)
  const untitled = kind === 'own' && !title.trim()
  const wrong = targetProblem(kind, target)
  const problem = useFormProblem(untitled ? 'Give it a name' : wrong)

  function pick(next: GoalKind) {
    setKind(next)
    setTyped(null)
  }

  async function save() {
    if (saving || !problem.check() || target == null) return
    const name = kind === 'own' ? title.trim() : null
    if (kind === 'weight' && target !== healthKg && !(await health.save({ ...health.targets, goalWeightKg: target }))) return
    try {
      if (!goal) await create.mutateAsync({ year, kind, title: name, target: kind === 'weight' ? null : target, sort_order: nextPlace(goals) })
      else if (kind !== 'weight') {
        const patch = { ...(target !== goal.target ? { target } : {}), ...(name !== goal.title ? { title: name } : {}), ...(tally !== goal.tally ? { tally } : {}) }
        if (Object.keys(patch).length) await update.mutateAsync({ id: goal.id, patch })
      }
      onClose()
    } catch { /* the hook said what failed */ }
  }

  async function remove() {
    if (!goal) return
    const name = goalName(goal)
    const result = await del.run([goal.id], { title: `Delete “${name}”?`, done: `${name} deleted` })
    if (result === 'deleted' || result === 'gone') onClose()
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={() => { void save() }}
      title={goal ? 'Edit goal' : 'New goal'}
      subtitle={goal && goal.kind !== 'own' ? `${goalName(goal)} · ${year}` : String(year)}
      size="sm"
      dismissible={!saving}
      footer={
        <FormFooter onCancel={close} onDelete={goal ? () => { void remove() } : undefined} deleteLabel="Delete goal" busy={saving} problem={problem.shown}>
          <Button variant="primary" onClick={() => { void save() }} loading={saving}>{goal ? 'Save' : 'Add'}</Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        {!goal && (
          <div>
            <label htmlFor="goal-kind" className="field-label">What</label>
            <Select id="goal-kind" value={kind} onChange={e => pick(e.target.value as GoalKind)} className="select">
              {left.map(k => <option key={k} value={k}>{GOAL_KINDS[k].label}</option>)}
            </Select>
          </div>
        )}
        {kind === 'own' && (
          <div>
            <label htmlFor="goal-title" className="field-label">Name</label>
            <input id="goal-title" key={kind} autoFocus={!goal} data-autofocus={!goal || undefined} value={title} onChange={e => setTitle(e.target.value)} maxLength={TITLE_MAX}
              placeholder="Try 20 new recipes" aria-invalid={!!problem.shown && untitled} className="input" />
          </div>
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <div>
            <label htmlFor="goal-target" className="field-label">{kind === 'weight' ? 'Goal weight' : 'Target'}</label>
            <Stepper key={kind} id="goal-target" label={kind === 'weight' ? 'Goal weight' : 'Target'} value={target} onChange={v => setTyped(v || null)} raw
              min={spec.min} max={spec.max} decimals={spec.decimals} step={spec.step} unit={spec.unit}
              next={target == null ? () => spec.first : undefined}
              invalid={!!problem.shown && !untitled} autoFocus={!goal && kind !== 'own'} />
          </div>
          {goal?.kind === 'own' && (
            <div>
              <label htmlFor="goal-tally" className="field-label">Done so far</label>
              <Stepper id="goal-tally" label="Done so far" value={tally} onChange={v => setTally(v ?? 0)} emptyIs={0} max={1_000_000} />
            </div>
          )}
        </div>
        <p className="text-meta text-fg-muted">{spec.from}.</p>
      </div>
    </ModalShell>
  )
}
