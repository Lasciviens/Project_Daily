import { useState } from 'react'
import { CalendarClock, SkipForward } from 'lucide-react'
import { ModalShell, entityModal, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { findTwinOn } from '../api/trainingPlanApi'
import { planTwinMessage } from '../plan/planTwins'
import type { EntityModalProps } from '../../../shared/modals/types'
import { Button, FormFooter } from '../../../shared/ui'
import { FieldLabel } from '../../../shared/components/plan-modal/fields'
import { DateTimeInput } from '../../../shared/components/TimeField'
import { formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { useTrainingPlanActions } from '../hooks/useTrainingPlanActions'
import { useSessionFirstDay } from '../hooks/useTrainingPlans'
import { movesPastWeek } from '../plan/sessionState'
import { SKIP_REASON_CHIPS, SKIP_REASON_MAX, composeSkipReason, isValidSkipReason } from '../plan/skippedRoutines'
import type { TrainingPlanRef } from '../api/trainingPlanApi'
import { useTodayStr } from '../../../shared/hooks/useToday'

const CHIP = 'min-h-[44px] rounded-full border px-3.5 text-body font-medium transition-colors duration-150'
const CHIP_ON = 'border-accent-500 bg-accent-500 text-on-accent'
const CHIP_OFF = 'border-line bg-surface text-fg-2 hover:bg-surface-hover'
// Room for the longest chip plus " — " inside the table's 500-character cap.
const DETAILS_MAX = SKIP_REASON_MAX - 20

const whenOf = (p: TrainingPlanRef) => [formatWeekdayDate(p.info.date), p.info.startHHMM].filter(Boolean).join(' · ')

/** `training-plan-move`: a new day and time for one planned session. The
 *  task and its block move together (migration 142), and its Apple Calendar
 *  event with them. */
export function TrainingPlanMoveModal({ request, onClose }: EntityModalProps<'training-plan-move'>) {
  const { plan, toDate } = request
  const actions = useTrainingPlanActions()
  const today = useTodayStr()
  // The day asked for ("Plan it" on a picked day); else a session planned in
  // the past moves to today by default, a coming one to its own day.
  const [date, setDate] = useState(toDate ?? (plan.info.date < today ? today : plan.info.date))
  const [time, setTime] = useState((plan.info.startHHMM ?? '18:00').slice(0, 5))
  // A session whose time this view doesn't know keeps its own unless one is picked.
  const [timeTouched, setTimeTouched] = useState(false)
  const pickTime = (t: string) => { setTime(t); setTimeTouched(true) }
  const unchanged = date === plan.info.date && (plan.info.startHHMM ? time === plan.info.startHHMM.slice(0, 5) : !timeTouched)
  // A week is the session's first day and the next six (owner, 26.10.2026: "If it is moved more than 7 days then it is skipped").
  const firstDay = useSessionFirstDay(plan)
  const pastWeek = date !== plan.info.date && movesPastWeek(firstDay, date)
  const close = useGuardedClose(useDirty([date, time]) && !actions.busy, onClose)
  const problem = useFormProblem(unchanged ? 'Pick another day or time' : null)

  const submit = async () => {
    if (actions.busy || !problem.check()) return
    // The same session already on that day: ask first (the plan editor's rule).
    if (date !== plan.info.date) {
      const twin = await findTwinOn(date, plan)
      if (twin && !(await entityModal.confirm({
        title: 'Plan this session twice?',
        message: `${planTwinMessage(twin)} Move it there anyway, or keep it where it is.`,
        confirmLabel: 'Move anyway',
        cancelLabel: 'Keep it here',
      }))) return
    }
    try { await actions.move(plan, date, plan.info.startHHMM || timeTouched ? time : null, pastWeek) } catch { return }
    onClose()
  }

  return (
    <ModalShell
      onClose={close}
      onSubmit={() => { void submit() }}
      size="sm"
      dismissible={!actions.busy}
      title="Move session"
      subtitle={`${plan.info.title} · ${whenOf(plan)}`}
      footer={
        <FormFooter onCancel={close} busy={actions.busy} problem={problem.shown}>
          <Button variant="primary" icon={<CalendarClock />} loading={actions.busy} onClick={() => void submit()}>Move</Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <FieldLabel>Day and time</FieldLabel>
          <DateTimeInput label="Day and time" date={date} time={time} className="input w-full" onChange={(d, t) => { if (d) setDate(d); if (t !== time) pickTime(t) }} />
        </div>
        {pastWeek && firstDay
          ? <p data-tone="warn" className="tone-text text-meta">
              7+ days after its first day: it stays in its own week (skipped on {formatWeekdayDate(firstDay)} unless done), and that week's session of this plan comes here instead — none if that one is already done or skipped.
            </p>
          : <p className="text-meta text-fg-muted">The task and the calendar move together.</p>}
      </div>
    </ModalShell>
  )
}

/**
 * `training-plan-skip`: skip one planned session. A reason is always required
 * (the owner's rule). It can be moved instead. (The routine skip with no plan
 * went with the Missed sessions card, 213; an older one is still undone from
 * its session's popup — sessionActions' undoSkip by its id.)
 */
export function TrainingPlanSkipModal({ request, onClose }: EntityModalProps<'training-plan-skip'>) {
  const { plan } = request
  const actions = useTrainingPlanActions()
  const [chip, setChip] = useState<string | null>(null)
  const [details, setDetails] = useState('')
  const reason = composeSkipReason(chip, details)
  const valid = isValidSkipReason(reason)
  const busy = actions.busy
  const dirty = useDirty([chip, details]) && !busy
  const close = useGuardedClose(dirty, onClose)
  const moveInstead = useGuardedClose(dirty, () => { onClose(); actions.openMove(plan) })
  const problem = useFormProblem(valid ? null : 'Pick one, or write at least 3 characters')

  const submit = async () => {
    if (busy || !problem.check()) return
    try {
      await actions.skip(plan, reason)
    } catch { return }
    onClose()
  }

  const instead = <Button icon={<CalendarClock />} disabled={busy} onClick={() => { void moveInstead() }} tip="Move it instead">Move</Button>

  return (
    <ModalShell
      onClose={close}
      onSubmit={() => { void submit() }}
      size="sm"
      dismissible={!busy}
      title="Skip session"
      subtitle={`${plan.info.title} · ${whenOf(plan)}`}
      footer={
        <FormFooter onCancel={close} busy={busy}>
          {instead}
          <Button variant="primary" icon={<SkipForward />} loading={busy} onClick={() => void submit()}>Skip session</Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="field-label" id="skip-reason-label">Why are you skipping it?</p>
          {/* Three buttons leave the footer no room for words on a phone: what is missing stands here. */}
          {problem.shown && <p role="alert" className="mb-2 text-meta font-medium text-danger">{problem.shown}</p>}
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="skip-reason-label">
            {SKIP_REASON_CHIPS.map(c => (
              <button key={c} type="button" aria-pressed={chip === c} className={`${CHIP} ${chip === c ? CHIP_ON : CHIP_OFF}`} onClick={() => setChip(prev => (prev === c ? null : c))}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <label className="flex flex-col gap-1">
          <span className="field-label">{chip ? 'Details (optional)' : 'Or write your own reason'}</span>
          <textarea
            value={details}
            onChange={e => setDetails(e.target.value)}
            rows={2}
            maxLength={DETAILS_MAX}
            aria-invalid={!!problem.shown}
            placeholder={chip ? 'e.g. flu since Thursday' : 'e.g. work trip to Bergen'}
            className="input w-full py-2"
          />
        </label>
        {!problem.shown && (
          <p className="text-meta text-fg-muted">
            {!valid
              ? 'A reason is required — pick one above or write at least 3 characters.'
              : 'The session shows as skipped, with your reason, and its task is cancelled. Undo brings it back.'}
          </p>
        )}
      </div>
    </ModalShell>
  )
}
