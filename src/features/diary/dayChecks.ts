// "Check your day" (the auto diary, Phase 2; owner, 11.12.2026: "if something is missing are seems faulty it should
// ask me questions with easy, short, quick answers or if wanted detailed ones"): which questions one Diary day asks.
// Pure — scripts/verify-diary-checks.cjs runs it through sucrase.
//
// Every rule reads the feature's own answer, never one of its own: the night filed under its wake day
// (`nightEndingOn`), Health's incomplete-night rule (`findIncompleteNights`, passed in), a repeat's day state
// (`repeatState`), the work log (`workLogOf`), Training's session state (`sessionState`, passed in), the dose state
// (`dosesOn`, passed in) and Food's eaten lines. A check whose data answers it stops firing by itself; a stored answer
// (`diary_checks`, migration 224) silences that (day, check, subject) for good. "Later" belongs to the card and is never
// stored, so the question comes back on the next visit. Only the last 7 days are asked about; an older day is a record.
// The card is shown for one day under that day's date, so a question never repeats the date (a phone would cut it).
import type { DiaryCheckAnswer, DiaryCheckCode, DiaryCheckRow } from './diaryCheckTypes'
import { nightEndingOn, nightMissingText, nightNoun } from '../health/healthDateLabels'
import { formatSleepHours } from '../health/healthAggregate'
import type { IncompleteNight } from '../health/sleepCompleteness'
import { repeatState, type RowState } from '../daily/dayItems'
import { addDaysIso, occursOn, type RepeatRule } from '../daily/recurrence'
import { workLogOf, type WorkLog } from '../items/workLog'
import type { SessionState } from '../training/plan/sessionState'
import type { TrainingPlanRef } from '../training/api/trainingPlanApi'
import type { EntityModalRequest } from '../../shared/modals/types'
import type { Dose } from '../supplements/supplementDoses'
import type { Task } from '../todo/types'

/** Days back from today a check may ask about (today − 7 … today). */
export const CHECK_DAYS = 7
/** No sleep for today's night is asked only from 12:00: Health Auto Export's 2-hourly catch-up has run by then. */
export const SLEEP_ASK_FROM_MIN = 12 * 60
/** A night under / over these hours asks "right?" (5 h: the coach's own rule — a night under 5 h trims or rests). */
export const SLEEP_SHORT_HOURS = 5
export const SLEEP_LONG_HOURS = 11
/** A work day of today is asked about this long after the repeat's planned end. */
export const WORK_ASK_AFTER_END_MIN = 30
/** Nothing eaten today is asked only from 20:00. */
export const FOOD_ASK_FROM_MIN = 20 * 60
/** An unmarked dose is asked about on these days back (today's belong to the dose reminders). */
export const DOSE_DAYS_BACK = { from: 1, to: 2 } as const

/** Whether `day` is one the card asks about: today − 7 … today. */
export function isCheckDay(day: string, today: string): boolean {
  return day <= today && day >= addDaysIso(today, -CHECK_DAYS)
}

// ── The facts each rule reads (each undefined / null until its read answered: a check never fires on a missing read) ──

export interface SleepFacts {
  /** The nights of the read (wake-day keys), as Health's sleep merge gives them. */
  nights: readonly { date: string; total: number }[]
  /** Wake days with a manual entry (`manualNightKeys`). */
  manual: ReadonlySet<string>
  /** Wake days the owner confirmed complete (migration 164). */
  confirmed: ReadonlySet<string>
  /** Health's own rule over the read, with the confirmations (`findIncompleteNights`). */
  incomplete: readonly IncompleteNight[]
}

/** A repeat as the schedule read gives it (`schedule_blocks`). */
export interface WorkRepeat extends RepeatRule {
  id: string
  title: string
  category: string
  start_time: string | null
  end_time: string | null
  /** My job (225): when one repeat is marked, only it is the work day asked about. */
  is_job?: boolean
}

/** A repeat's day's task, when it is one (156), as `repeatDayTaskQuery` reads it. */
export type WorkDayTask = Pick<Task, 'status' | 'closed_reason' | 'details'>

export interface WorkFacts {
  repeats: readonly WorkRepeat[]
  /** Each repeat's day task by repeat id — null when the day is no task yet; a repeat not in the map hasn't answered. */
  tasks: ReadonlyMap<string, WorkDayTask | null>
}

/** A planned training session of the day that no workout closed (Training's `dayDataFor` → `openPlans`). */
export interface TrainingOpen {
  /** What the stored answer is about: the session's task id, else its block's, else its weekly plan's. */
  subject: string
  title: string
  status: SessionState
  /** The session's own action target (`useTrainingPlanActions`). */
  ref: TrainingPlanRef
  /** The session's own popup. */
  more: EntityModalRequest
}

export type DoseFact = Pick<Dose, 'key' | 'scheduleId' | 'title' | 'date' | 'time' | 'status'>

/** Food's day rows (`useDayNutrition`): a plan row is intent, a log row is eaten. */
export interface FoodLine {
  source: 'plan' | 'log'
  meal_slot: string
  logEntry?: { supplement_schedule_id?: string | null } | null
}

export interface DayCheckFacts<D extends DoseFact = DoseFact> {
  day: string
  today: string
  /** Minutes after midnight now (the device clock — Oslo). */
  nowMin: number
  answers: readonly Pick<DiaryCheckRow, 'day' | 'check_code' | 'subject'>[]
  sleep?: SleepFacts | null
  work?: WorkFacts | null
  training?: readonly TrainingOpen[] | null
  doses?: readonly D[] | null
  food?: readonly FoodLine[] | null
}

// ── The questions ──

export interface WorkDay {
  repeat: WorkRepeat
  task: WorkDayTask | null
  state: RowState
  log: WorkLog | null
}

interface CheckBase {
  /** `${day}|${code}|${subject}` — one question. */
  key: string
  subject: string
  /** The question, in full (its row cuts it; the tooltip has it all). */
  question: string
  /** What a typed note is stored with (the check's own settled answer). */
  settle: DiaryCheckAnswer
}

export type DayCheck<D extends DoseFact = DoseFact> =
  | CheckBase & { code: 'sleep_missing' }
  | CheckBase & { code: 'sleep_cut'; night: IncompleteNight }
  | CheckBase & { code: 'sleep_odd'; total: number }
  | CheckBase & { code: 'work_where'; work: WorkDay }
  /** `planned`: the repeat's own start and end where the log has none ("As planned"); null without a planned time. */
  | CheckBase & { code: 'work_times'; work: WorkDay; planned: { in: string; out: string } | null }
  | CheckBase & { code: 'training_open'; session: TrainingOpen }
  /** One dose (its own subject), or the day's several (subject '': a note on the row is about them all). */
  | CheckBase & { code: 'dose_open'; doses: D[] }
  | CheckBase & { code: 'food_none' }

/** Each check's settled answer — what a typed note on it is stored with (the note says the rest). */
export const CHECK_SETTLE: Record<DiaryCheckCode, DiaryCheckAnswer> = {
  sleep_missing: 'not_tracked', sleep_cut: 'fine', sleep_odd: 'fine', work_where: 'unknown', work_times: 'unknown',
  training_open: 'unknown', dose_open: 'unknown', food_none: 'not_tracked',
}

/** What a stored note is about, said in one or two words above it. */
export const CHECK_TOPIC: Record<DiaryCheckCode, string> = {
  sleep_missing: 'Sleep', sleep_cut: 'Sleep', sleep_odd: 'Sleep', work_where: 'Work day', work_times: 'Work day',
  training_open: 'Training', dose_open: 'Supplement', food_none: 'Food',
}

const minutesOf = (t: string | null | undefined): number | null => {
  const m = t ? /^(\d{2}):(\d{2})/.exec(t) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
const hhmm = (t: string | null | undefined): string | null => (t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : null)

/** A uuid as the database's `subject` check wants it (lower case), else ''. */
const subjectId = (id: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : '')

/** The job's day on `day` (`occursOn`, the one test): the Work repeat marked My job (225 — owner, 12.12.2026: "Not
 *  all work tasks are same.. This one is the one that represent my physical working env. So just this one spesfic task
 *  should be like this not other work tasks"), or none. With no job marked nothing about work is asked: the card
 *  shows "Mark your job" instead (`jobToMark`). The card reads the day task. */
export function workRepeatsOn<R extends WorkRepeat>(repeats: readonly R[], day: string): R[] {
  const job = repeats.find(r => r.category === 'work' && r.is_job === true)
  return job && occursOn(job, day) ? [job] : []
}

/** The Work repeat "Mark your job" opens (its item screen, All days), while Work repeats exist and none is the job —
 *  the earliest by its start; null otherwise. */
export function jobToMark<R extends WorkRepeat>(repeats: readonly R[]): R | null {
  const work = repeats.filter(r => r.category === 'work')
  if (!work.length || work.some(r => r.is_job === true)) return null
  return [...work].sort((a, b) => (a.start_time ?? '99').localeCompare(b.start_time ?? '99'))[0]
}

/** A work day of today may be asked about only once its planned end + 30 min has passed (a repeat with no time, or
 *  one that ends past midnight, from the next day). */
function workAskable(r: WorkRepeat, f: DayCheckFacts): boolean {
  if (f.day < f.today) return true
  const start = minutesOf(r.start_time), end = minutesOf(r.end_time)
  if (start == null || end == null || end <= start) return false
  return f.nowMin >= end + WORK_ASK_AFTER_END_MIN
}

/** The day's open questions, in the contract's code order. */
export function dayChecks<D extends DoseFact>(f: DayCheckFacts<D>): DayCheck<D>[] {
  const { day, today } = f
  if (!isCheckDay(day, today)) return []
  const answered = new Set(f.answers.filter(a => a.day === day).map(a => `${a.check_code}|${a.subject}`))
  const out: DayCheck<D>[] = []
  const add = (c: DistributiveOmit<DayCheck<D>, 'key' | 'settle'>) => {
    if (answered.has(`${c.code}|${c.subject}`)) return
    out.push({ ...c, key: `${day}|${c.code}|${c.subject}`, settle: CHECK_SETTLE[c.code] } as DayCheck<D>)
  }
  const noun = nightNoun(day, today)

  // Sleep (C1–C3): the night filed under this wake day.
  if (f.sleep) {
    const night = nightEndingOn(f.sleep.nights, day)
    if (!night) {
      if (day < today || f.nowMin >= SLEEP_ASK_FROM_MIN) add({ code: 'sleep_missing', subject: '', question: `${nightMissingText(day, today)}?` })
    } else {
      const cut = f.sleep.incomplete.find(n => n.date === day)
      if (cut) {
        add({ code: 'sleep_cut', subject: '', night: cut, question: `Asleep ${cut.startClock} (usual ${cut.typicalStartClock}) — complete?` })
      } else if (!f.sleep.manual.has(day) && !f.sleep.confirmed.has(day)
        && (night.total < SLEEP_SHORT_HOURS || night.total > SLEEP_LONG_HOURS)) {
        add({ code: 'sleep_odd', subject: '', total: night.total, question: `Slept ${formatSleepHours(night.total)} ${noun} — right?` })
      }
    }
  }

  // Work (C4a, then C4b once where is known or answered).
  if (f.work) {
    for (const repeat of workRepeatsOn(f.work.repeats, day)) {
      if (!f.work.tasks.has(repeat.id)) continue
      const subject = subjectId(repeat.id)
      if (!subject || !workAskable(repeat, f)) continue
      const task = f.work.tasks.get(repeat.id) ?? null
      const state = repeatState(task, day, today)
      if (state === 'skipped') continue
      const log = workLogOf(task?.details)
      const work: WorkDay = { repeat, task, state, log }
      const whereAnswered = answered.has(`work_where|${subject}`)
      if (!log?.where && !whereAnswered) {
        add({ code: 'work_where', subject, work, question: `Work day (${repeat.title}): where?` })
        continue
      }
      // On leave (225) is answered: no times to ask.
      if (log?.where === 'leave' || (log?.in && log?.out)) continue
      const start = hhmm(repeat.start_time), end = hhmm(repeat.end_time)
      const planned = start && end && start < end ? { in: log?.in ?? start, out: log?.out ?? end } : null
      const missing = !log?.in && !log?.out ? 'in and out' : !log?.in ? 'in' : 'out'
      add({ code: 'work_times', subject, work, planned, question: `Work day (${repeat.title}): ${missing}?` })
    }
  }

  // Training (C5): a past day's session still missed or pending — today is the Today tab's.
  if (f.training && day < today) {
    for (const s of f.training) {
      const subject = subjectId(s.subject)
      if (!subject || (s.status !== 'missed' && s.status !== 'pending')) continue
      add({ code: 'training_open', subject, session: s, question: `${s.title}: no workout logged — did you train?` })
    }
  }

  // Supplements (C6): yesterday's and the day before's doses nobody marked — one row for the day ("3 doses missed —
  // taken?", All taken / All skipped; each dose's own choice is Open). One dose keeps its own words and subject.
  if (f.doses && day <= addDaysIso(today, -DOSE_DAYS_BACK.from) && day >= addDaysIso(today, -DOSE_DAYS_BACK.to)) {
    const open = f.doses.filter(dose => {
      const id = subjectId(dose.scheduleId)
      const time = hhmm(dose.time)
      return !!id && !!time && dose.date === day && dose.status === 'missed' && !answered.has(`dose_open|${id}|${time}`)
    })
    // A day's shared answer (several doses, subject '') also covers the one dose left after the others were marked.
    if (open.length === 1 && !answered.has('dose_open|')) {
      const [dose] = open
      const time = hhmm(dose.time)!
      // Only past days ask (today's doses are the reminders'): a dose not marked then is "missed" — the one word.
      add({ code: 'dose_open', subject: `${subjectId(dose.scheduleId)}|${time}`, doses: open, question: `${dose.title} ${time} missed — taken?` })
    } else if (open.length > 1) {
      add({ code: 'dose_open', subject: '', doses: open, question: `${open.length} doses missed — taken?` })
    }
  }

  // Food (C7): nothing eaten logged, a scheduled dose's line and the supplement meal left out.
  if (f.food && (day < today || f.nowMin >= FOOD_ASK_FROM_MIN)) {
    const eaten = f.food.some(m => m.source === 'log' && m.meal_slot !== 'supplement' && !m.logEntry?.supplement_schedule_id)
    if (!eaten) add({ code: 'food_none', subject: '', question: 'Nothing eaten logged — did you eat?' })
  }

  return out
}

/** The day's stored answers that carry the owner's typed note — shown under their question (owner, 12.12.2026: "Note
 *  on the question (Recommended)"). */
export function notesOn<R extends Pick<DiaryCheckRow, 'day' | 'note'>>(answers: readonly R[], day: string): R[] {
  return answers.filter(a => a.day === day && !!a.note && /\S/.test(a.note))
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
