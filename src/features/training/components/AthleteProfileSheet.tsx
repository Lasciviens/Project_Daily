import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ModalShell } from '../../../shared/modals'
import { SegmentedControl } from '../../../shared/ui'
import { Stepper } from '../../../shared/ui/Stepper'
import { useAthleteProfile, useUpsertAthleteProfile } from '../hooks/useAthleteProfile'
import type { Equipment, ExperienceLevel, TrainingGoal } from '../types.athlete'
import { LimitationsList } from './LimitationsList'
import { MusclePreferencesList } from './MusclePreferencesList'
import { Link } from 'react-router-dom'

// Settings-style form, not a save-and-close dialog: every field autosaves on
// change/blur (same convention as the Food Today Goals editor's pills/steppers
// and Media's `personal_note` "saves on blur"; the notes also on closing) — so there is no Save/Cancel
// footer here, the header × is the only way out. `useUpsertAthleteProfile`
// already carries its own success toast ("Profile saved"), so each tap gets
// the mandatory feedback without this component wiring any of its own.

// The training focus only. Losing fat or gaining weight is the PHASE of the
// goal (Cut / Maintain / Gain, edited in "Your goal" from Food, Daily or
// Health), so 'fat_loss' is gone here — an old 'fat_loss' row reads as General.
const FOCUS_OPTIONS: { value: TrainingGoal; label: string }[] = [
  { value: 'strength',    label: 'Strength' },
  { value: 'hypertrophy', label: 'Hypertrophy' },
  { value: 'general',     label: 'General' },
]

const EXPERIENCE_OPTIONS: { value: ExperienceLevel; label: string }[] = [
  { value: 'novice',       label: 'Novice' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced',     label: 'Advanced' },
]

const EQUIPMENT_OPTIONS: { value: Equipment; label: string }[] = [
  { value: 'home', label: 'Home' },
  { value: 'gym',  label: 'Gym' },
  { value: 'both', label: 'Both' },
]

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      {children}
      {hint && <p className="mt-1 text-meta text-fg-muted">{hint}</p>}
    </div>
  )
}

function DaysStepper({ value, onChange }: { value: number | null; onChange: (v: number) => void }) {
  const v = value ?? 3
  return <Stepper label="Training days" value={v} min={1} max={7} unit={v === 1 ? 'day' : 'days'} onChange={n => { if (n !== null) onChange(n) }} />
}

/**
 * The free-text field: saved when you leave the box, and when the sheet closes. Back closes it while the box still has the
 * focus, so no blur comes: an unsaved text is saved then too (as a game's notes, games/popup/GameNotes).
 */
function ProfileNotes({ saved }: { saved: string }) {
  const { mutate } = useUpsertAthleteProfile()
  const [draft, setDraft] = useState(saved)
  // A save elsewhere (or the first answer) replaces the text only while it is untouched.
  const [base, setBase] = useState(saved)
  if (saved !== base) { setBase(saved); if (draft === base) setDraft(saved) }

  const pending = useRef<string | null>(null)
  const save = useRef(mutate)
  useEffect(() => { save.current = mutate })
  useEffect(() => { pending.current = draft.trim() !== saved.trim() ? draft.trim() : null }, [draft, saved])
  const commit = useCallback(() => {
    const text = pending.current
    if (text === null) return
    pending.current = null
    save.current({ notes: text || null })
  }, [])
  useEffect(() => commit, [commit])

  return (
    <textarea
      aria-label="Notes"
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      rows={3}
      placeholder='e.g. "shoulder flares up above 70% on overhead work"'
      className="input w-full py-2"
    />
  )
}

interface Props {
  open: boolean
  onClose: () => void
}

export function AthleteProfileSheet({ open, onClose }: Props) {
  const { data: profile } = useAthleteProfile()
  const upsert = useUpsertAthleteProfile()

  return (
    <ModalShell open={open} onClose={onClose} title="Training profile" size="md">
      <div className="flex flex-col gap-5">
        <Field label="Training focus" hint={<>What your training aims at. Cutting or gaining is the phase of your goal — set it in Your goal, from <Link to="/recipes" onClick={onClose} className="font-semibold text-accent-600">Food</Link> or <Link to="/health?section=goal" onClick={onClose} className="font-semibold text-accent-600">Health → Goal progress</Link>.</>}>
          <SegmentedControl<TrainingGoal>
            value={profile?.goal ?? ('' as TrainingGoal)}
            onChange={goal => upsert.mutate({ goal })}
            options={FOCUS_OPTIONS}
            size="sm"
            fullWidth
          />
        </Field>

        <Field label="Experience">
          <SegmentedControl<ExperienceLevel>
            value={profile?.experience_level ?? ('' as ExperienceLevel)}
            onChange={experience_level => upsert.mutate({ experience_level })}
            options={EXPERIENCE_OPTIONS}
            size="sm"
            fullWidth
          />
        </Field>

        <Field label="Training days per week">
          <DaysStepper
            value={profile?.training_days_per_week ?? null}
            onChange={training_days_per_week => upsert.mutate({ training_days_per_week })}
          />
        </Field>

        <Field label="Equipment access">
          <SegmentedControl<Equipment>
            value={profile?.equipment_access ?? ('' as Equipment)}
            onChange={equipment_access => upsert.mutate({ equipment_access })}
            options={EQUIPMENT_OPTIONS}
            size="sm"
            fullWidth
          />
        </Field>

        <Field label="Notes — nuance the pills can't capture">
          <ProfileNotes saved={profile?.notes ?? ''} />
        </Field>

        <div className="border-t border-line pt-4">
          <LimitationsList />
        </div>

        <div className="border-t border-line pt-4">
          <MusclePreferencesList />
        </div>

        <div className="border-t border-line pt-4">
          <p className="field-label">Current program</p>
          <p className="text-meta text-fg-muted">
            Which routines you&apos;re running now lives on the Training page&apos;s Plan tab, next to what they plan per muscle.{' '}
            <Link to="/training?tab=plan" onClick={onClose} className="font-semibold text-accent-600">Open Plan</Link>
          </p>
        </div>
      </div>
    </ModalShell>
  )
}
