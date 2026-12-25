import { useState, type ReactNode } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Clock, ListChecks, MoreHorizontal, PencilLine, X } from 'lucide-react'
import { Button, Card, CardHeader, IconButton, KeepRoom, RowList, Skeleton, Truncate } from '../../../shared/ui'
import { useEntityModal } from '../../../shared/modals'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useConfirmSleepNight } from '../../health/hooks/useSleepConfirmations'
import { useSetWorkDayLog } from '../../items/useWorkLog'
import { useAnswerJobDay } from '../../items/useJobDay'
import { JOB_ANSWER_TIP, JOB_ANSWERS } from '../../items/jobDay'
import { WORK_WHERE_LABEL } from '../../items/workLog'
import { useTrainingPlanActions } from '../../training/hooks/useTrainingPlanActions'
import { useSkipDose, useTakeDoses } from '../../supplements/hooks/useSupplements'
import type { Dose } from '../../supplements/supplementDoses'
import { useAnswerDiaryCheck } from '../hooks/useDiaryChecks'
import { useDayCheckFacts } from '../hooks/useDayCheckFacts'
import { CHECK_TOPIC, dayChecks, isCheckDay, notesOn, type DayCheck } from '../dayChecks'
import type { DiaryCheckAnswer, DiaryCheckCode, DiaryCheckRow } from '../diaryCheckTypes'

/** Rows shown before "N more" (Needs a decision's anatomy). */
const FIRST = 3
/** The note's limit (224's check). */
const NOTE_MAX = 1000

// Personal → Diary's "Check your day" (owner, 11.12.2026: "if something is missing are seems faulty it should ask me
// questions with easy, short, quick answers or if wanted detailed ones"): one row per open question of the day shown
// (dayChecks.ts), each with 2–4 one-tap answers that call the feature's own action (its toast and Undo are the
// feature's), More (the feature's own sheet or page), Note (a typed answer, saved as typed — owner, 12.12.2026: "Note
// on the question (Recommended)") and Later (not stored: asked again next visit). Only the last 7 days ask; a day with
// nothing to ask shows no card.

export function DiaryChecksCard({ day }: { day: string }) {
  const today = useTodayStr()
  if (!isCheckDay(day, today)) return null
  return <DayChecks key={day} day={day} today={today} />
}

function DayChecks({ day, today }: { day: string; today: string }) {
  const qc = useQueryClient()
  const { facts, loading, failed, answers, markJob } = useDayCheckFacts(day, today)
  const [later, setLater] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  const checks = loading ? [] : dayChecks(facts).filter(c => !later.has(c.key))
  const notes = loading ? [] : notesOn(answers.data ?? [], day)
  // No job marked (225): work is asked about only for the job — one row to mark it instead, never stored.
  const jobRow = !loading && markJob && !later.has('mark-job') ? markJob : null
  const shown = all ? checks : checks.slice(0, FIRST)
  const count = checks.length + (jobRow ? 1 : 0)

  const body = loading || (!count && !notes.length && !failed.length) ? null : (
    <Card className="@container">
      <CardHeader icon={<ListChecks />} title="Check your day" action={count > 0 ? <span className="count-badge">{count}</span> : undefined} />
      {count > 0 && (
        <RowList as="ul" scope={String(all)} className="flex flex-col divide-y divide-line">
          {jobRow && <MarkJobRow repeat={jobRow} onLater={() => setLater(s => new Set(s).add('mark-job'))} />}
          {shown.map(c => <CheckRow key={c.key} check={c} day={day} today={today} onLater={() => setLater(s => new Set(s).add(c.key))} />)}
        </RowList>
      )}
      {checks.length > FIRST && (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll(a => !a)}>
          {all ? 'Show fewer' : `${checks.length - FIRST} more`}
        </Button>
      )}
      {notes.length > 0 && (
        <RowList as="ul" className={count > 0 ? 'mt-2 flex flex-col gap-1.5 border-t border-line pt-2' : 'flex flex-col gap-1.5'}>
          {notes.map(n => <NoteRow key={n.id} row={n} />)}
        </RowList>
      )}
      {failed.length > 0 && (
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-x-2 text-meta text-fg-muted">
          Couldn't check: {failed.join(', ')}
          <Button size="sm" variant="ghost" className="-ml-2"
            onClick={() => { void qc.refetchQueries({ type: 'active', predicate: q => q.state.status === 'error' }) }}>
            Try again
          </Button>
        </p>
      )}
    </Card>
  )

  return (
    // Inside the 7-day window the card's room is kept from the first visit (the skeleton's height — about the card's
    // with a question or two): Check your day landing on an unreserved Diary moved it 138 px (review, 14.12.2026).
    <KeepRoom ids={[`diary-checks:${day}`, 'diary-checks']} loading={loading} remember={!failed.length}
      skeleton={<Card><Skeleton className="h-7 w-40" /><Skeleton className="mt-3 h-14 w-full" /></Card>}>
      {body}
    </KeepRoom>
  )
}

/** "Mark your job" (225; owner, 12.12.2026: "So just this one spesfic task should be like this not other work tasks"):
 *  while Work repeats exist and none is the job, work is asked about only once one is — Mark opens the earliest Work
 *  repeat's item screen on All days, where the My job switch is. Later hides it for this visit; nothing is stored. */
function MarkJobRow({ repeat, onLater }: { repeat: { id: string }; onLater: () => void }) {
  const modal = useEntityModal()
  return (
    <li className="flex items-center gap-1.5 py-2 first:pt-0 last:pb-0">
      <Truncate as="p" className="min-w-0 flex-1 text-body text-fg">Which repeat is your job?</Truncate>
      <Button size="sm" tip="Mark — open your work repeat and turn on My job (only that one asks where you worked)"
        onClick={() => modal.open({ kind: 'schedule-block', id: repeat.id, startScope: 'all' })}>Mark</Button>
      <LaterButton onLater={onLater} />
    </li>
  )
}

/** Later, the most used: one tap, its clock and tip (never inside ⋯). */
function LaterButton({ onLater }: { onLater: () => void }) {
  return <IconButton size="sm" label="Later — ask again on the next visit" onClick={onLater}><Clock /></IconButton>
}

/** A row's ⋯ (review, 14.12.2026: not a row of unlabelled icons): Open (the feature's own page or popup) and Note (a
 *  typed answer), each its word, its full meaning in the tip. One entry is its own icon button, with no menu. */
function CheckMenu({ entries }: { entries: readonly { label: string; tip: string; icon: ReactNode; run: () => void }[] }) {
  if (entries.length === 1) {
    const [e] = entries
    return <IconButton size="sm" label={e.tip} onClick={e.run}>{e.icon}</IconButton>
  }
  return (
    <Menu as="div" className="shrink-0">
      <MenuButton className="icon-btn h-9 w-9 text-fg-muted [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" title="More — open or note" aria-label="More — open or note">
        <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden />
      </MenuButton>
      <MenuItems anchor="bottom end" transition className="menu w-48 [--anchor-gap:4px] transition duration-150 data-[closed]:scale-95 data-[closed]:opacity-0 motion-reduce:transition-none">
        {entries.map(e => (
          <MenuItem key={e.label}>
            <button type="button" title={e.tip} aria-label={e.tip} onClick={e.run} className="menu-item [&_svg]:h-4 [&_svg]:w-4">
              <span aria-hidden className="contents">{e.icon}</span>
              <span aria-hidden>{e.label}</span>
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  )
}

/** One answer button: 1–2 words, its full meaning in the tip. */
interface Chip { label: string; tip: string; run: () => void }

function CheckRow({ check, day, today, onLater }: { check: DayCheck<Dose>; day: string; today: string; onLater: () => void }) {
  const a = useCheckActions(day, today)
  const [noteOpen, setNoteOpen] = useState(false)
  const { chips, more } = answersFor(check, a)
  return (
    // A phone: the question with ⋯ (Open, Note) and Later, the answers under it; a wide card: one line.
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-1 py-2 [grid-template-areas:'q_i'_'c_c'] first:pt-0 last:pb-0 @[40rem]:grid-cols-[minmax(0,1fr)_auto_auto] @[40rem]:[grid-template-areas:'q_c_i']">
      <Truncate as="p" className="min-w-0 text-body text-fg [grid-area:q]">{check.question}</Truncate>
      <div className="flex items-center gap-0.5 [grid-area:i]">
        <CheckMenu entries={[
          ...(more ? [{ label: 'Open', tip: more.tip, icon: <ChevronRight />, run: more.run }] : []),
          { label: 'Note', tip: 'Note — answer in your own words', icon: <PencilLine />, run: () => setNoteOpen(o => !o) },
        ]} />
        <LaterButton onLater={onLater} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 [grid-area:c]">
        {chips.map(c => (
          <Button key={c.label} size="sm" tip={c.tip} disabled={a.busy} onClick={c.run}>{c.label}</Button>
        ))}
      </div>
      {noteOpen && (
        <div className="col-span-full">
          <NoteBox initial="" label={check.question} busy={a.busy}
            onSave={note => a.answer(check, check.settle, note, () => setNoteOpen(false))}
            onClose={() => setNoteOpen(false)} />
        </div>
      )}
    </li>
  )
}

/** A stored note, under what it was about; Edit opens it in the same box. */
function NoteRow({ row }: { row: DiaryCheckRow }) {
  const answer = useAnswerDiaryCheck()
  const [editing, setEditing] = useState(false)
  return (
    <li className="flex flex-col gap-1">
      <div className="flex min-w-0 items-start gap-1">
        <p className="min-w-0 flex-1 text-body text-fg">
          <span className="text-meta text-fg-muted">{CHECK_TOPIC[row.check_code]} · your note</span>
          <Truncate as="span" lines={3} className="block whitespace-pre-line">{row.note}</Truncate>
        </p>
        {!editing && <IconButton size="sm" label="Edit — change your note" onClick={() => setEditing(true)}><PencilLine /></IconButton>}
      </div>
      {editing && (
        <NoteBox initial={row.note ?? ''} label={`${CHECK_TOPIC[row.check_code]} note`} busy={answer.isPending}
          onSave={note => answer.mutate(
            { day: row.day, checkCode: row.check_code, subject: row.subject, answer: row.answer, note },
            { onSuccess: () => setEditing(false) },
          )}
          onClose={() => setEditing(false)} />
      )}
    </li>
  )
}

/** The one-field box of a typed answer: saved exactly as typed (≤ 1000 characters, not only spaces). */
function NoteBox({ initial, label, busy, onSave, onClose }: { initial: string; label: string; busy: boolean; onSave: (note: string) => void; onClose: () => void }) {
  const [text, setText] = useState(initial)
  const ok = /\S/.test(text) && text.length <= NOTE_MAX && text !== initial
  return (
    <form className="flex items-start gap-1.5" onSubmit={e => { e.preventDefault(); if (ok) onSave(text) }}>
      <div className="min-w-0 flex-1">
        {/* Tapping Note is asking to type: the box takes the focus. */}
        <textarea autoFocus aria-label={`Your note: ${label}`} className="input min-h-[2.75rem] w-full max-w-md resize-y" rows={2}
          maxLength={NOTE_MAX} value={text} onChange={e => setText(e.target.value)} placeholder="In your own words" />
        {text.length > NOTE_MAX - 100 && <p className="text-micro tabular-nums text-fg-muted">{text.length} / {NOTE_MAX}</p>}
      </div>
      <Button type="submit" size="sm" variant="primary" tip="Save — keep this note on the question" loading={busy} disabled={!ok}>Save</Button>
      <IconButton size="sm" label="Cancel — close without saving" onClick={onClose}><X /></IconButton>
    </form>
  )
}

/** The actions a row's answers call — each the feature's own hook. */
function useCheckActions(day: string, today: string) {
  const navigate = useNavigate()
  const modal = useEntityModal()
  const answerQ = useAnswerDiaryCheck()
  const confirm = useConfirmSleepNight()
  const workLog = useSetWorkDayLog()
  const jobDay = useAnswerJobDay()
  const training = useTrainingPlanActions()
  const take = useTakeDoses()
  const skipDose = useSkipDose()
  const sleepPage = (hours?: number) => navigate(`/health?date=${day}&period=day&section=sleep${hours ? `&addNight=${hours}` : ''}`)
  return {
    day, today, navigate, modal, sleepPage, confirm, workLog, jobDay, training, take, skipDose,
    busy: answerQ.isPending || confirm.isPending || workLog.isPending || jobDay.isPending || training.busy || take.isPending || skipDose.isPending,
    /** A stored answer ("Fine", "Not tracked", "Not sure", a note): part C's hook says it with Undo. */
    answer: (c: { code: DiaryCheckCode; subject: string }, answer: DiaryCheckAnswer, note: string | null = null, done?: () => void) =>
      answerQ.mutate({ day, checkCode: c.code, subject: c.subject, answer, note }, { onSuccess: () => done?.() }),
  }
}
type Actions = ReturnType<typeof useCheckActions>

/** Each check's one-tap answers and its More. A More a chip already does is left out (Fix, Log food). */
function answersFor(c: DayCheck<Dose>, a: Actions): { chips: Chip[]; more: Omit<Chip, 'label'> | null } {
  const healthMore = { tip: 'More — open this night in Health → Sleep', run: () => a.sleepPage() }
  const quiet = (p: Promise<unknown>) => { void p.catch(() => { /* the action said why */ }) }
  switch (c.code) {
    case 'sleep_missing':
      // Owner, 12.12.2026: "No, open the form" — a length opens Health's Add night with it; nothing saves in one tap.
      return {
        chips: [
          ...[6, 7, 8].map(h => ({ label: `${h} h`, tip: `${h} h — open Add night in Health with ${h} hours, to check and save`, run: () => a.sleepPage(h) })),
          { label: 'Not tracked', tip: 'Not tracked — no sleep was recorded that night; don\'t ask again', run: () => a.answer(c, 'not_tracked') },
        ],
        more: healthMore,
      }
    case 'sleep_cut': {
      const label = c.night.date === a.today ? 'Last night' : `The night to ${formatDate(c.night.date)}`
      return {
        chips: [{ label: 'It\'s complete', tip: 'It\'s complete — you fell asleep that late; the night is right as it is', run: () => a.confirm.mutate({ date: c.night.date, label }) }],
        more: healthMore,
      }
    }
    case 'sleep_odd':
      return {
        chips: [
          { label: 'Right', tip: 'Right — the night is as recorded', run: () => a.answer(c, 'fine') },
          { label: 'Fix', tip: 'Fix — open this night in Health → Sleep to correct it', run: () => a.sleepPage() },
        ],
        more: null,
      }
    case 'work_where':
    case 'work_times': {
      const { repeat } = c.work
      const more = { tip: 'More — open this work day (where, in and out)', run: () => a.modal.open({ kind: 'schedule-block', id: repeat.id, occurrenceDate: a.day, startScope: 'day' }) }
      if (c.code === 'work_where') {
        // The job day's question (225), its one list and its one answer: Home / Office tick the day and set Where
        // (useAnswerJobDay), On leave opens the question on its reason — the same as a tick of the day.
        return {
          chips: JOB_ANSWERS.map(answer => ({
            label: WORK_WHERE_LABEL[answer], tip: JOB_ANSWER_TIP[answer],
            run: () => (answer === 'leave'
              ? a.modal.open({ kind: 'job-day', scheduleBlockId: repeat.id, date: a.day, title: repeat.title, leave: true })
              : a.jobDay.mutate({ scheduleBlockId: repeat.id, date: a.day, title: repeat.title, answer })),
          })),
          more,
        }
      }
      const { planned } = c
      return {
        chips: [
          ...(planned ? [{
            label: `${planned.in}–${planned.out}`, tip: `As planned — in ${planned.in}, out ${planned.out}`,
            run: () => a.workLog.mutate({ scheduleBlockId: repeat.id, date: a.day, log: { in: planned.in, out: planned.out } }),
          }] : []),
          { label: 'Not sure', tip: 'Not sure — you don\'t remember the times; don\'t ask again', run: () => a.answer(c, 'unknown') },
        ],
        more,
      }
    }
    case 'training_open': {
      const { ref, more } = c.session
      return {
        chips: [
          { label: 'Did it', tip: 'Did it — mark the session done', run: () => quiet(a.training.markDone(ref)) },
          { label: 'Skipped', tip: 'Skipped — skip the session (asks why)', run: () => a.training.openSkip(ref) },
          { label: 'Moved', tip: 'Moved — move the session to another day', run: () => a.training.openMove(ref) },
        ],
        more: { tip: 'More — open the session', run: () => a.modal.open(more) },
      }
    }
    case 'dose_open': {
      const { doses } = c
      // One row for the day: one dose keeps its own words; several are answered together, each its own through More
      // (the day's dose sheet). The doses' own hooks either way.
      if (doses.length === 1) {
        const [dose] = doses
        return {
          chips: [
            { label: 'Taken', tip: `Taken — ${dose.title} taken at ${dose.time} that day`, run: () => a.take.mutate({ doses }) },
            { label: 'Skipped', tip: `Skipped — ${dose.title} not taken that day`, run: () => a.skipDose.mutate(dose) },
          ],
          more: { tip: 'More — open the dose', run: () => a.modal.open({ kind: 'supplement-dose', date: dose.date, scheduleId: dose.scheduleId, time: dose.time }) },
        }
      }
      return {
        chips: [
          { label: 'All taken', tip: `All taken — the ${doses.length} doses taken at their times that day`, run: () => a.take.mutate({ doses }) },
          { label: 'All skipped', tip: `All skipped — none of the ${doses.length} doses taken that day`, run: () => a.skipDose.mutate(doses) },
        ],
        more: { tip: 'More — each dose of the day on its own', run: () => a.modal.open({ kind: 'supplement-dose', date: doses[0].date }) },
      }
    }
    case 'food_none':
      return {
        chips: [
          { label: 'Log food', tip: 'Log food — add what you ate that day', run: () => a.modal.open({ kind: 'food-log', date: a.day }) },
          { label: 'Not tracked', tip: 'Not tracked — you didn\'t log food that day; don\'t ask again', run: () => a.answer(c, 'not_tracked') },
        ],
        more: null,
      }
  }
}
