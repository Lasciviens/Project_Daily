import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter } from '../../../shared/ui'
import { useCreateHevyExercise } from '../hooks/useHevyExerciseTemplates'
import {
  HEVY_EQUIPMENT, HEVY_EXERCISE_TYPES, HEVY_MUSCLE_GROUPS, HEVY_TITLE_MAX,
  customExercisePayload, equipmentLabel, exerciseTypeLabel, muscleLabel, type CustomExerciseForm,
} from '../hevyEnums'
import { Select } from '../../../shared/components/Select'

const BLANK: CustomExerciseForm = { title: '', exerciseType: 'weight_reps', equipment: '', muscleGroup: '', otherMuscles: [] }

/**
 * Exercises → New exercise: a custom exercise made in Hevy (POST
 * /v1/exercise_templates with Hevy's own enums), then read back by id and
 * stored here, so it is in the library, the routine editor and the log form
 * at once. Hevy has no delete for it in its API: remove one in the Hevy app.
 */
export function CreateExerciseModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  // The form mounts only while open, so each opening starts blank.
  return open ? <CreateExerciseForm onClose={onClose} /> : null
}

function CreateExerciseForm({ onClose }: { onClose: () => void }) {
  const create = useCreateHevyExercise()
  const [form, setForm] = useState<CustomExerciseForm>(BLANK)
  const set = (patch: Partial<CustomExerciseForm>) => setForm(f => ({ ...f, ...patch }))
  const toggleOther = (m: string) => set({ otherMuscles: form.otherMuscles.includes(m) ? form.otherMuscles.filter(x => x !== m) : [...form.otherMuscles, m] })

  const saving = create.isPending
  const close = useGuardedClose(useDirty(form) && !saving, onClose)
  const checked = customExercisePayload(form)
  const problem = useFormProblem('error' in checked ? checked.error : null)
  async function submit() {
    if (saving || !problem.check() || 'error' in checked) return
    try { await create.mutateAsync(checked.payload) } catch { return }
    onClose()
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={() => { void submit() }}
      title="New exercise"
      subtitle="Made in Hevy, then added here"
      size="sm"
      dismissible={!saving}
      footer={
        <FormFooter onCancel={close} busy={saving} problem={problem.shown}>
          <Button variant="primary" onClick={submit} loading={saving}>Add</Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        <div>
          <label htmlFor="new-exercise-title" className="field-label">Name</label>
          <input id="new-exercise-title" type="text" value={form.title} maxLength={HEVY_TITLE_MAX}
            autoFocus data-autofocus aria-invalid={!!problem.shown && !form.title.trim()}
            onChange={e => set({ title: e.target.value })} placeholder="e.g. Cable Y Raise" className="input w-full" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label htmlFor="new-exercise-type" className="field-label">Logged as</label>
            <Select id="new-exercise-type" value={form.exerciseType} onChange={e => set({ exerciseType: e.target.value })} className="select w-full">
              {HEVY_EXERCISE_TYPES.map(t => <option key={t} value={t}>{exerciseTypeLabel(t)}</option>)}
            </Select>
          </div>
          <div>
            <label htmlFor="new-exercise-equipment" className="field-label">Equipment</label>
            <Select id="new-exercise-equipment" value={form.equipment} onChange={e => set({ equipment: e.target.value })} className="select w-full">
              <option value="" disabled>Pick</option>
              {HEVY_EQUIPMENT.map(v => <option key={v} value={v}>{equipmentLabel(v)}</option>)}
            </Select>
          </div>
          <div>
            <label htmlFor="new-exercise-muscle" className="field-label">Main muscle</label>
            <Select id="new-exercise-muscle" value={form.muscleGroup}
              onChange={e => set({ muscleGroup: e.target.value, otherMuscles: form.otherMuscles.filter(m => m !== e.target.value) })} className="select w-full">
              <option value="" disabled>Pick</option>
              {HEVY_MUSCLE_GROUPS.map(v => <option key={v} value={v}>{muscleLabel(v)}</option>)}
            </Select>
          </div>
        </div>
        <fieldset>
          <legend className="field-label">Other muscles <span className="font-normal text-fg-muted">(optional)</span></legend>
          <div className="flex flex-wrap gap-1.5">
            {HEVY_MUSCLE_GROUPS.filter(m => m !== form.muscleGroup).map(m => (
              <button key={m} type="button" aria-pressed={form.otherMuscles.includes(m)} onClick={() => toggleOther(m)}
                className="chip px-2.5 py-1 aria-pressed:border-accent-500 aria-pressed:bg-accent-500 aria-pressed:text-on-accent">
                {muscleLabel(m)}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </ModalShell>
  )
}
