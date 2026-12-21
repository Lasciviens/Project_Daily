import { useState, type ReactNode } from 'react'
import { Building2, CalendarOff, House } from 'lucide-react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import type { EntityModalProps } from '../../../shared/modals/types'
import { Button, cx } from '../../../shared/ui'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useImportSend } from '../../calendar/imports/useImportMarks'
import { useAnswerJobDay } from '../useJobDay'
import { JOB_ANSWER_TIP, JOB_ANSWERS, JOB_REASON_MAX, jobReasonProblem, type JobAnswer } from '../jobDay'
import { WORK_WHERE_LABEL } from '../workLog'

// The job day's question on tick (migration 225; owner, 12.12.2026: "it should ask me if I was home or office and 3d
// option is on leave (when choosed ask why -optional)" … "And lastly mark it skipped"). One popup for every way in
// (useJobDayQuestion) and the Diary's Check your day (`leave`: opened on On leave). Home and Office answer in one tap
// (the day ticked, Where set); On leave opens its one-line Why? and Skip day skips it with the reason. Cancel, Esc,
// Back and the backdrop do nothing.

// The one list (jobDay.JOB_ANSWERS, its words WORK_WHERE_LABEL and JOB_ANSWER_TIP) — the Diary's chips use it too.
const ICON: Record<JobAnswer, ReactNode> = { home: <House />, office: <Building2 />, leave: <CalendarOff /> }
const ANSWERS = JOB_ANSWERS.map(value => ({ value, label: WORK_WHERE_LABEL[value], tip: JOB_ANSWER_TIP[value], icon: ICON[value] }))

export function JobDayModal({ request, onClose }: EntityModalProps<'job-day'>) {
  const { scheduleBlockId, date, title, taskId } = request
  const today = useTodayStr()
  const answer = useAnswerJobDay()
  const importSend = useImportSend()
  const [leave, setLeave] = useState(!!request.leave)
  const [why, setWhy] = useState('')
  const [sending, setSending] = useState<JobAnswer | null>(null)
  const problem = jobReasonProblem(why)
  const busy = sending !== null
  const question = date === today ? 'Where are you working today?' : `Where were you on ${formatDate(date)}?`

  const send = async (value: JobAnswer) => {
    setSending(value)
    try {
      if (value === 'leave') {
        // A skipped day of an accepted iPhone repeat leaves the series on the iPhone too: D11 / IT021 first (as Skip this day).
        const outcome = await importSend.run({ scheduleBlockId, taskId }, {
          title: `Skip “${title}” on ${formatDate(date)}?`,
          change: () => answer.mutateAsync({ scheduleBlockId, date, title, answer: 'leave', why }),
        })
        if (outcome !== 'failed') onClose()
        return
      }
      await answer.mutateAsync({ scheduleBlockId, date, title, answer: value })
      onClose()
    } catch {
      // The mutation said why; the question stays open to try again.
    } finally {
      setSending(null)
    }
  }

  const pick = (value: JobAnswer) => {
    if (value === 'leave') { setLeave(true); return }
    void send(value)
  }

  return (
    <ModalShell
      onClose={onClose}
      size="sm"
      dismissible={!busy}
      title={title}
      // Today asks about now; a past day keeps "Where were you?" (review, 14.12.2026).
      subtitle={question}
      // The footer only with Skip day (On leave picked): otherwise an answer is one tap and the × closes.
      footer={leave ? (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button block className="sm:w-auto" onClick={onClose} disabled={busy} tip="Cancel — leave the day as it is">Cancel</Button>
          <Button block className="sm:w-auto" variant="primary" icon={<CalendarOff />} loading={sending === 'leave'} disabled={busy || !!problem}
            tip="Skip day — mark the day skipped: on leave" onClick={() => void send('leave')}>Skip day</Button>
        </div>
      ) : undefined}
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2" role="group" aria-label={question}>
          {ANSWERS.map(a => {
            const on = a.value === 'leave' && leave
            return (
              <button key={a.value} type="button" title={a.tip} aria-label={a.tip} aria-pressed={a.value === 'leave' ? leave : undefined}
                disabled={busy} onClick={() => pick(a.value)}
                className={cx(
                  'press-feedback flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-body font-medium transition-colors motion-reduce:transition-none disabled:opacity-50 [&_svg]:h-5 [&_svg]:w-5',
                  on ? 'border-accent-500 bg-accent-50 text-accent-700' : 'border-line bg-surface text-fg-2 hover:bg-surface-hover',
                  sending === a.value && 'motion-safe:animate-pulse',
                )}>
                <span aria-hidden className="contents">{a.icon}</span>
                <span aria-hidden className="whitespace-nowrap">{a.label}</span>
              </button>
            )
          })}
        </div>
        {leave && (
          <form className="flex flex-col gap-1" onSubmit={e => { e.preventDefault(); if (!problem && !busy) void send('leave') }}>
            <label htmlFor="job-day-why" className="field-label">Why? <span className="font-normal text-fg-muted">(optional)</span></label>
            <input id="job-day-why" className="input w-full" autoFocus={!request.leave || undefined} maxLength={JOB_REASON_MAX + 20}
              value={why} onChange={e => setWhy(e.target.value)} placeholder="Vacation, sick …" enterKeyHint="done" autoComplete="off" />
            {problem && <p role="alert" className="text-meta text-danger">{problem}</p>}
          </form>
        )}
      </div>
    </ModalShell>
  )
}
