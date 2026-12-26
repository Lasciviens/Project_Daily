import type { ReactNode } from 'react'
import { formatDate } from '../../../shared/utils/dateFormat'
import { MenuItem, MenuItems } from '@headlessui/react'
import {
  AlertTriangle, Briefcase, CalendarArrowUp, Clock, CornerDownRight, Pencil, Repeat,
  RotateCcw, SkipForward, Timer, Trash2, Undo2,
} from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { Struck, Tick, TonePill, Truncate, cx } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { useAsked } from '../../../shared/hooks/useAsked'
import { holdTick, releaseTick, useTickedNow } from '../../../shared/hooks/useTickHold'
import { addDaysIso, type RepeatRule } from '../recurrence'
import { repeatEndNote } from '../../items/itemCalendarFields'
import { useDeleteTimeBlock, useMoveSlot } from '../hooks/useSchedule'
import { useRepeatDay } from '../../items/useItems'
import { useJobDayQuestion } from '../../items/useJobDayQuestion'
import type { RepeatDayAction } from '../../items/itemTypes'
import { TrainingPlanMenu } from '../../training/components/session/TrainingPlanActions'
import { useTrainingPlanActions } from '../../training/hooks/useTrainingPlanActions'
import { SESSION_LABEL, SESSION_TONE, sessionActions, sessionStatus } from '../../training/plan/sessionState'
import { planStateWord } from '../../training/sessionRef'
import { useDoneElsewhere } from '../../training/hooks/useDoneElsewhere'
import { planFacts } from '../../training/plan/planFacts'
import type { TrainingPlanRef } from '../../training/api/trainingPlanApi'
import type { useDayPlanContext } from '../../training/hooks/usePlanContext'
import type { TaskStatus } from '../../todo/types'
import { hourLabel, repeatDayOffers, repeatDayRequest, repeatState, rowTimeZone, untilLabel, type DayRow } from '../dayItems'
import { todayStr, formatLocalDate } from '../../../shared/utils/dateUtils'
import { zoneTag } from '../../../shared/utils/timeZone'
import { WorkLogPill } from '../../items/components/WorkLogPill'
import { workLogOf } from '../../items/workLog'
import { ImportBadge } from '../../calendar/imports/ImportMark'
import { useImportMarks, useImportSend } from '../../calendar/imports/useImportMarks'
import { importMarkOf, spanText } from '../../items/itemRules'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { PHONE_ROW } from '../../todo/phoneRow'

// ─────────────────────────────────────────────────────────────────────────────
//  The rows of Daily's one day list (DayAgenda). A task row is the shared
//  ToDoItem; everything else is drawn here in the same shape — tick (or a
//  mark when there is nothing to tick) · title · pills · ⋯ — so the list reads
//  as one thing whatever table a row lives in:
//   - a repeat's day: tick / skip / undo that one day (useRepeatDay — it says
//     "Done for 15.10.2026 · Undo"), the Repeat mark, Missed / Skipped (a
//     skipped day has no tick, a missed one keeps its late tick — repeatDayOffers),
//     and a work day's log from its task ("Office · 08:12–16:05", 222) —
//     "Work log…" in ⋯ opens the day itself (This day), where its fields are;
//   - a training session: the session's own status and actions (unchanged);
//   - a slot with no task (made before "Convert old items"): no tick, +30 min /
//     next day / delete behind ⋯;
//   - a Google event the app didn't make: its calendar mark, no tick;
//   - the part after midnight of yesterday's thing: a continuation line.
//  Timed rows sit beside the time gutter (start, end, the slot's colour, an
//  overlap mark).
// ─────────────────────────────────────────────────────────────────────────────

// time_blocks / schedule_blocks.color is a user-picked tag; each maps onto a
// tone so both themes work.
const EDGE: Record<string, string> = {
  blue:   'border-r-info',
  green:  'border-r-success',
  orange: 'border-r-warn',
  purple: 'border-r-highlight',
  accent: 'border-r-accent-500',
  red:    'border-r-danger',
}

function edgeOf(row: DayRow): string {
  const tag = (row.item?.block ?? row.item?.template)?.color
  if (!tag) return 'border-r-transparent'
  return EDGE[tag] ?? EDGE.accent
}

/** The time column beside a timed row: start, where a span ends, whose clock it is when not the phone's (183: "Oslo";
 *  `hideZone` when the Schedule heading says it once for every row), its colour, an overlap. */
export function TimeGutter({ row, hideZone = false }: { row: DayRow; hideZone?: boolean }) {
  const phone = useBreakpoint() === 'phone'
  const zone = hideZone ? null : zoneTag(rowTimeZone(row))
  if (phone) return <PhoneGutter row={row} zone={zone} />
  return (
    <div className={cx('flex w-12 shrink-0 flex-col items-end border-r-2 pr-1.5 pt-2.5 tabular-nums', edgeOf(row))}>
      <span className="text-meta font-semibold leading-none text-fg">{hourLabel(row.startHour ?? 0)}</span>
      {row.endHour !== null && <span className="mt-1 text-micro leading-none text-fg-muted">–{untilLabel(row.endHour)}</span>}
      {zone && (
        <span className="mt-1 flex max-w-full text-micro leading-none text-fg-muted">
          <Truncate fullText={`${zone} time`}>{zone}</Truncate>
        </span>
      )}
      {row.overlaps && <AlertTriangle data-tone="danger" className="tone-text mt-1 h-3 w-3" aria-label="Overlaps another plan" />}
    </div>
  )
}

/** The phone row's time column: from the heading's left edge, two lines at most — an overlap stands beside the end. */
function PhoneGutter({ row, zone }: { row: DayRow; zone: string | null }) {
  return (
    <>
      <div className="flex w-[54px] shrink-0 flex-col items-start pt-[9px] tabular-nums">
        <span className="text-meta font-semibold leading-none text-fg">{hourLabel(row.startHour ?? 0)}</span>
        {row.endHour !== null && (
          <span className="mt-1 flex flex-wrap items-center gap-1 text-micro leading-none text-fg-muted">
            –{untilLabel(row.endHour)}
            {row.overlaps && <AlertTriangle data-tone="danger" className="tone-text h-2.5 w-2.5" aria-label="Overlaps another plan" />}
          </span>
        )}
        {zone && <span className="mt-1 flex max-w-full text-micro leading-none text-fg-muted"><Truncate fullText={`${zone} time`}>{zone}</Truncate></span>}
      </div>
      <span aria-hidden className={cx('my-1.5 shrink-0 rounded-full border-r-2', edgeOf(row))} />
    </>
  )
}

/** The now-line between timed rows (today only). */
export function NowMarker({ hour }: { hour: number }) {
  if (useBreakpoint() === 'phone') return (
    <div className="my-1 flex items-center" data-tone="danger" aria-label={`Now, ${hourLabel(hour)}`}>
      <span className="tone-text w-[52px] shrink-0 text-micro font-semibold leading-none tabular-nums">{hourLabel(hour)}</span>
      <span className="tone-dot !h-1.5 !w-1.5" aria-hidden />
      <span className="mr-4 flex-1 border-t border-danger/40" aria-hidden />
    </div>
  )
  return (
    <div className="flex items-center gap-1.5" data-tone="danger" aria-label={`Now, ${hourLabel(hour)}`}>
      <span className="tone-text w-12 shrink-0 pr-2 text-right text-micro font-semibold tabular-nums">{hourLabel(hour)}</span>
      <span className="tone-dot !h-1.5 !w-1.5" aria-hidden />
      <span className="flex-1 border-t border-danger/40" aria-hidden />
    </div>
  )
}

// ── Row anatomy (the same as ToDoItem's: 44px row, tick, title, pills, ⋯) ──

const ROW = 'group relative flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-row bg-surface px-3 py-2 transition-colors duration-150 press-feedback hover:bg-surface-hover'
// The tick's 44px tap area reaches into the row's padding (-my-2), so a
// one-line row stays 44px tall.
const LEAD = '-my-2 -ml-3 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center lg:my-0 lg:ml-0 lg:mt-0.5 lg:h-5 lg:min-h-0 lg:w-5 lg:min-w-0'

/** The tick's box: the phone's narrow column, else the 44px one. */
const useTickBox = () => (useBreakpoint() === 'phone' ? PHONE_ROW.tick : LEAD)

/** Where there is nothing to tick: what the row is, in the tick's place. */
function Mark({ children, label }: { children: ReactNode; label: string }) {
  const phone = useBreakpoint() === 'phone'
  return <span className={cx(phone ? PHONE_ROW.mark : LEAD, 'text-fg-faint [&_svg]:h-4 [&_svg]:w-4')} aria-label={label} role="img">{children}</span>
}

/** A repeat's mark on its row, with its end when it has one (193: "until 31.12.2026", "last time" on its last day). */
function RepeatMark({ rule, day }: { rule: RepeatRule | null | undefined; day: string }) {
  const end = repeatEndNote(rule, day)
  return (
    <>
      <Repeat className="text-fg-muted" aria-label={end ? `Repeats ${end}` : 'Repeats'} />
      {end && <span aria-hidden className="whitespace-nowrap text-micro tabular-nums text-fg-muted">{end}</span>}
    </>
  )
}

function RowShell({ lead, title, icons, pills, menu, onOpen, dim, struck, ticked }: {
  lead: ReactNode; title: string; icons?: ReactNode; pills?: ReactNode; menu?: ReactNode; onOpen: () => void; dim?: boolean
  /** Done: the title is struck through, as a done task's is. */
  struck?: boolean
  /** Ticked here a moment ago (useTickedNow): the line crosses the words, and the row dims after it. */
  ticked?: boolean
}) {
  const phone = useBreakpoint() === 'phone'
  return (
    <div
      role="button" tabIndex={0}
      onClick={onOpen}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}
      className={cx(phone ? cx(PHONE_ROW.row, 'bg-surface hover:bg-surface-hover') : ROW, 'transition-[opacity,background-color]', dim && !ticked && 'opacity-60')}
    >
      {lead}
      <div className={cx('min-w-0 flex-1', !phone && 'py-0.5')}>
        <p className={cx('flex min-w-0 items-start gap-1.5 text-body leading-snug', struck ? 'text-fg-faint' : 'text-fg')}>
          {/* The row opens the editor, which shows the whole title. */}
          <Truncate lines={2} reveal="none" fullText={title}><Struck done={!!struck} now={ticked}>{title}</Struck></Truncate>
          {icons && <span className="mt-[3px] flex shrink-0 items-center gap-1 [&_svg]:h-3.5 [&_svg]:w-3.5">{icons}</span>}
        </p>
        {pills && <div className={phone ? 'pill-line' : 'mt-1 flex flex-wrap items-center gap-1.5'}>{pills}</div>}
      </div>
      {menu}
    </div>
  )
}

interface MenuEntry { key: string; label: string; icon: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean }

function EntriesMenu({ entries }: { entries: readonly MenuEntry[] }) {
  const phone = useBreakpoint() === 'phone'
  if (entries.length === 0) return null
  const box = phone ? PHONE_ROW.menu : '-my-2 shrink-0'
  return (
    <RowMenu className={box}>{() => (
      <MenuItems anchor="bottom end" className="menu w-56 [--anchor-gap:4px]">
        {entries.map((e, n) => (
          <div key={e.key} className="contents">
            {e.danger && n > 0 && <div className="menu-sep" role="separator" />}
            <MenuItem disabled={e.disabled}>
              <button type="button" onClick={e.onSelect} className={cx('menu-item data-[disabled]:opacity-40 [&_svg]:h-4 [&_svg]:w-4', e.danger && 'is-danger')}>
                <span aria-hidden className="contents">{e.icon}</span>
                <Truncate>{e.label}</Truncate>
              </button>
            </MenuItem>
          </div>
        ))}
      </MenuItems>
    )}</RowMenu>
  )
}

const NowWord = () => <span className="shrink-0 text-micro font-semibold text-accent-600">now</span>

// ── A day of a repeating plan ───────────────────────────────────────────────

/** Tick, skip and undo ONE day of a repeat (useRepeatDay reports it and offers Undo). */
export function RepeatRow({ row, active }: { row: DayRow; active: boolean }) {
  const modal = useEntityModal()
  const tickBox = useTickBox()
  const repeatDay = useRepeatDay()
  const askJob = useJobDayQuestion()
  const r = row.repeat!
  // The tick answers at once, and until the lists have read it back; the hook's own toast says what was saved.
  const asked = useAsked(row.state)
  const done = asked.shown === 'done'
  const skipped = asked.shown === 'skipped'
  const missed = asked.shown === 'missed'
  const ticked = useTickedNow(row.key)
  const act = (action: RepeatDayAction) => {
    // The job's day with no Where yet asks Home / Office / On leave first (225); its answer does the tick.
    const send = () => {
      if (action === 'done') holdTick(row.key)
      else releaseTick(row.key)
      const write = repeatDay.mutateAsync({ scheduleBlockId: r.scheduleBlockId, date: r.date, action, title: row.title })
      if (action === 'skip') void write.catch(() => {})
      else asked.ask(action === 'done' ? 'done' : repeatState(null, r.date, todayStr()), write)
    }
    if (action === 'done' && askJob({ scheduleBlockId: r.scheduleBlockId, date: r.date, title: row.title, details: row.task?.details, taskId: row.task?.id }, send)) return
    send()
  }
  // An accepted iPhone repeat (220): a skipped day leaves the series on the iPhone too (an EXDATE) — never on a
  // read-only calendar (IT021), and on an invited one only after D11's Send (useImportSend).
  const importSend = useImportSend()
  const skip = () => {
    void importSend.run({ scheduleBlockId: r.scheduleBlockId, taskId: row.task?.id }, {
      title: `Skip “${row.title}” on ${formatDate(r.date)}?`,
      change: () => repeatDay.mutateAsync({ scheduleBlockId: r.scheduleBlockId, date: r.date, action: 'skip', title: row.title }),
    })
  }
  // A day already acted on is its own task + slot (142): the sheet opens it
  // and offers This day / All days; a day nobody acted on opens the plan on that day.
  const open = () => (r.acted && row.task
    ? modal.open({ kind: 'task', id: row.task.id })
    : modal.open(repeatDayRequest(r.scheduleBlockId, r.date)))
  // A Work repeat's day (222): its log is the day's own (This day), never the rule's.
  const workDay = row.item?.template?.category === 'work'
  const mark = importMarkOf(useImportMarks(), { scheduleBlockId: r.scheduleBlockId, taskId: row.task?.id })
  const openDay = () => (r.acted && row.task
    ? modal.open({ kind: 'task', id: row.task.id })
    : modal.open({ ...repeatDayRequest(r.scheduleBlockId, r.date), startScope: 'day' }))

  // A skipped day has no tick (only Undo skip in ⋯); a missed one keeps its late tick and Skip this day.
  const offers = repeatDayOffers(asked.shown)
  const entries: MenuEntry[] = ([
    { key: 'edit', label: 'Edit', icon: <Pencil />, onSelect: open },
    offers.menu === 'undo-skip'
      ? { key: 'undo', label: 'Undo skip', icon: <Undo2 />, onSelect: () => act('undo') }
      : offers.menu === 'not-done'
        ? { key: 'undo', label: 'Reopen', icon: <RotateCcw />, onSelect: () => act('undo') }
        : mark?.readOnly ? null : { key: 'skip', label: 'Skip this day', icon: <SkipForward />, onSelect: skip },
    ...(workDay ? [{ key: 'work-log', label: 'Work log', icon: <Briefcase />, onSelect: openDay }] : []),
  ] as (MenuEntry | null)[]).filter((e): e is MenuEntry => !!e)
  return (
    <RowShell
      lead={offers.tick
        ? <Tick checked={done} onToggle={() => act(done ? 'undo' : 'done')} disabled={repeatDay.isPending} justDone={ticked} saving={asked.saving}
            className={tickBox} label={done ? 'Mark as not done' : 'Mark this day done'} />
        : <Mark label="Skipped (Undo skip is in More actions)"><SkipForward /></Mark>}
      title={row.title}
      icons={<><RepeatMark rule={row.item?.template} day={r.date} />{mark && <ImportBadge mark={mark} />}{active && <NowWord />}</>}
      pills={skipped || missed || workLogOf(row.task?.details) ? <>
        {/* A day skipped On leave (225) says so in its log's pill: "On leave · Vacation". */}
        {skipped ? (workLogOf(row.task?.details)?.where === 'leave' ? null : <TonePill tone="neutral">Skipped</TonePill>)
          : missed ? <TonePill tone="danger">Missed</TonePill> : null}
        <WorkLogPill details={row.task?.details} />
      </> : undefined}
      menu={<EntriesMenu entries={entries} />}
      onOpen={open}
      dim={done || skipped}
      struck={done}
      ticked={ticked}
    />
  )
}

// ── A planned training session ──────────────────────────────────────────────

type PlanContext = ReturnType<typeof useDayPlanContext>

/** The session as it is: its task (and slot), an older slot with no task, a
 *  day of a repeating plan that is a task (156 — made on its day), or one
 *  with no task yet. */
function trainingPlanOf(row: DayRow, planCtx: PlanContext): TrainingPlanRef {
  const i = row.item!
  const b = i.block
  const date = i.planDate
  const target: TrainingPlanRef['target'] = i.kind === 'recurring'
    ? (row.task ? { kind: 'task', taskId: row.task.id, blockId: null } : { kind: 'weekly', templateId: i.canonicalId, date })
    : i.taskId ? { kind: 'task', taskId: i.taskId, blockId: i.canonicalId } : { kind: 'block', blockId: i.canonicalId }
  const routineId = b?.source_type === 'training_session' ? b.source_id ?? null : null
  return {
    target,
    info: {
      title: i.title, date,
      startHHMM: i.startHour >= 0 && !i.spillover ? hourLabel(i.startHour) : null,
      minutes: i.startHour >= 0 ? Math.round((i.endHour - i.startHour) * 60) || null : null,
      routineId: b?.task_routine_id ?? row.task?.hevy_routine_id ?? routineId ?? planCtx.routineOf({ title: i.title, date }),
    },
  }
}

export function TrainingRow({ row, planCtx, nowHour, active }: { row: DayRow; planCtx: PlanContext; nowHour: number; active: boolean }) {
  const modal = useEntityModal()
  const tickBox = useTickBox()
  const phone = useBreakpoint() === 'phone'
  const actions = useTrainingPlanActions()
  const i = row.item!
  const b = i.block
  const plan = trainingPlanOf(row, planCtx)
  // The row's task (its slot's, or the day's own — 156) is the session's truth.
  const t = row.task
  const facts = planFacts({
    date: plan.info.date, startHHMM: plan.info.startHHMM, minutes: plan.info.minutes,
    taskId: t?.id ?? i.taskId ?? null, taskStatus: t?.status ?? (b?.task_status as TaskStatus | null | undefined) ?? null,
    taskWorkoutId: t?.hevy_workout_id ?? b?.task_workout_id ?? null, taskRoutineId: t?.hevy_routine_id ?? b?.task_routine_id ?? null,
    taskMissed: t ? t.closed_reason === 'missed' : b?.task_status === 'cancelled' && b?.task_closed_reason === 'missed',
    firstDate: t?.first_plan_date ?? b?.task_first_plan_date ?? null,
    routineId: plan.info.routineId,
  }, { today: formatLocalDate(new Date()), nowHHMM: hourLabel(nowHour), skips: planCtx.skips, hasActivity: planCtx.hasActivity })
  const status = sessionStatus(facts)
  // A day of a repeating plan (with its day's task or not): the plan's own entries too.
  const weekly = i.kind === 'recurring' ? { templateId: i.canonicalId } : null
  const can = sessionActions(status, { hasTask: plan.target.kind === 'task', weekly: !!weekly })
  // The tick shows on the tap; until the session's own answer it is a shade lighter, and a failed write takes it back.
  const asked = useAsked(status.state === 'done')
  const ticked = useTickedNow(row.key)
  const isDone = asked.shown
  const mark = isDone || status.state === 'skipped' || status.state === 'missed' ? status.state : null
  // Closed by a workout on another day (a late workout completes its week's plan): "Done 26.11.2026", opens that workout.
  const elsewhere = useDoneElsewhere(status, plan.info.date)
  const open = () => (elsewhere
    ? modal.open({ kind: 'training-session', workoutId: elsewhere.workoutId })
    : modal.open({ kind: 'training-session', plan: { kind: i.kind === 'recurring' ? 'recurring' : 'block', id: i.canonicalId, date: plan.info.date } }))
  const toggle = () => {
    if (!isDone && can.includes('done')) { holdTick(row.key); asked.ask(true, actions.markDone(plan)) }
    else if (isDone && can.includes('reopen')) { releaseTick(row.key); asked.ask(false, actions.reopen(plan)) }
  }
  const canToggle = asked.saving || (isDone ? can.includes('reopen') || status.state !== 'done' : can.includes('done') || status.state === 'done')
  return (
    <RowShell
      lead={<Tick checked={isDone} onToggle={toggle} disabled={!canToggle || actions.busy} justDone={ticked} saving={asked.saving} className={tickBox}
        title={canToggle ? undefined : isDone ? 'Done by a workout' : SESSION_LABEL[status.state]}
        label={isDone ? (canToggle ? 'Reopen the session' : 'Done by a workout') : canToggle ? 'Mark the session done' : SESSION_LABEL[status.state]} />}
      title={row.title}
      icons={<>{(i.kind === 'recurring' || row.repeat) && <RepeatMark rule={i.template} day={i.planDate} />}{active && <NowWord />}</>}
      pills={mark ? <TonePill tone={SESSION_TONE[mark]}>{planStateWord(mark, elsewhere)}</TonePill> : undefined}
      menu={<div className={phone ? PHONE_ROW.menu : '-my-2 flex shrink-0 items-center'} onClick={e => e.stopPropagation()}><TrainingPlanMenu plan={plan} status={status} weekly={weekly} skipId={facts.skipId} /></div>}
      onOpen={open}
      dim={isDone || status.state === 'skipped'}
      struck={isDone}
      ticked={ticked}
    />
  )
}

// ── A slot with no task, a Google event, a continuation ─────────────────────

export function SlotRow({ row, past, active }: { row: DayRow; past: boolean; active: boolean }) {
  const modal = useEntityModal()
  const update = useMoveSlot()
  const remove = useDeleteTimeBlock()
  const i = row.item!
  const date = i.block?.date ?? i.planDate
  const open = () => modal.open({ kind: 'time-block', id: i.canonicalId })
  // An iPhone event's slot (220): a read-only calendar's can't move or go (IT021) — only Edit…; an invited one's
  // move asks D11's question first (useImportSend).
  const importSend = useImportSend()
  const refs = { blockId: i.canonicalId, taskId: i.taskId }
  const mark = importSend.markOf(refs)
  const readOnly = mark?.readOnly === true
  const start = i.block?.start_time
  const move = (title: string, patch: { start_time: string } | { date: string }) => {
    // Undo puts back the day or the start it had. Not for an iPhone event: moving it back would be a second change there.
    const back = mark ? null : 'date' in patch ? { date } : start ? { start_time: start } : null
    void importSend.run(refs, { title, change: () => update.mutateAsync({ id: i.canonicalId, title: row.title, patch, back }) })
  }
  const edit: MenuEntry = { key: 'edit', label: 'Edit', icon: <Pencil />, onSelect: open }
  const entries: MenuEntry[] = readOnly ? [edit] : [
    edit,
    ...(row.startHour !== null ? [{
      key: 'later', label: '30 minutes later', icon: <Timer />,
      onSelect: () => move(`Move “${row.title}” 30 minutes later?`, { start_time: `${hourLabel(Math.min(23.5, row.startHour! + 0.5))}:00` }),
    }] : []),
    { key: 'tomorrow', label: 'Move to the next day', icon: <CalendarArrowUp />, onSelect: () => move(`Move “${row.title}” to the next day?`, { date: addDaysIso(date, 1) }) },
    {
      key: 'delete', label: 'Delete', icon: <Trash2 />, danger: true, disabled: remove.busy,
      onSelect: () => { void remove.run([i.canonicalId], { title: `Delete “${row.title}”?`, done: 'Slot deleted' }) },
    },
  ]
  return (
    <RowShell
      lead={<Mark label="A slot with no task"><Clock /></Mark>}
      title={row.title}
      icons={active ? <NowWord /> : undefined}
      menu={<EntriesMenu entries={entries} />}
      onOpen={open}
      dim={past}
    />
  )
}

/** A slot's task that hasn't loaded yet (it is read by id): the row still opens it. */
export function LinkedTaskRow({ row }: { row: DayRow }) {
  const modal = useEntityModal()
  const phone = useBreakpoint() === 'phone'
  const taskId = row.item?.taskId
  return (
    <RowShell
      lead={<Tick checked={row.state === 'done'} onToggle={() => {}} disabled label="Loading the task" className={phone ? PHONE_ROW.tick : undefined} />}
      title={row.title}
      onOpen={() => { if (taskId) modal.open({ kind: 'task', id: taskId }) }}
      dim={row.state !== 'open'}
    />
  )
}

/** The part after midnight of yesterday's slot, plan or event: it opens the same thing. */
export function ContinuationRow({ row, onOpen, past }: { row: DayRow; onOpen: () => void; past: boolean }) {
  const i = row.item
  const mark = importMarkOf(useImportMarks(), {
    blockId: i?.kind === 'block' ? i.canonicalId : null, taskId: i?.taskId, scheduleBlockId: i?.kind === 'recurring' ? i.canonicalId : null,
  })
  return (
    <RowShell
      lead={<Mark label={row.span ? 'Continued' : 'Continued from yesterday'}><CornerDownRight /></Mark>}
      title={row.title}
      icons={row.repeat || i?.kind === 'recurring' || mark ? <>
        {(row.repeat || i?.kind === 'recurring') && <Repeat className="text-fg-muted" aria-label="Repeats" />}
        {mark && <ImportBadge mark={mark} />}
      </> : undefined}
      pills={row.span ? <TonePill tone="neutral">{spanText(row.span)}</TonePill> : undefined}
      onOpen={onOpen}
      dim={past || row.state === 'done' || row.state === 'skipped'}
    />
  )
}
