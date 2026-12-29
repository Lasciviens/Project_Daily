import { useMemo } from 'react'
import { queryOptions, useMutationState, useQueries, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk, STALE, type InvalidationGroup } from '../../../shared/query'
import { putRowsInCache } from '../../../shared/query/cachePatch'
import { dueNow, shown } from '../../../shared/query/instantWrites'
import { useKeptWrite } from '../../../shared/outbox'
import { holdTick, releaseTick } from '../../../shared/hooks/useTickHold'
import { toast } from '../../../app/store'
import { shiftDateStr, todayStr } from '../../../shared/utils/dateUtils'
import { useNow } from '../../home/hooks/useNow'
import { DAYS_FOOD, dropFromDays } from '../../daily/dayCache'
import {
  fetchDoseFacts, fetchStockLines, fetchSupplementSchedule, fetchSupplementSchedules, removeTakenLines, saveSupplementSchedule,
  setDoseState, setSupplementPause, type SupplementScheduleInput,
} from '../api/supplementsApi'
import { FACTS, lineKey, patchFacts, refOf, sameDose, withState } from '../doseCache'
import {
  doseHistory, dosesOn, exceptAfterPause, isPaused, localNow, pauseStartDay, pauseWords, resumePause, stockLeft,
  type Dose, type DoseFacts, type DoseHistory, type LocalNow, type StockLeft, type SupplementSchedule, type TakenDose,
} from '../supplementDoses'
import { doseKey, dosesTap, keptSkip, keptTake, keptUnskip, named, showSkipped, type DosesTap, type NamedDose } from './keptDoses'
import { useTodayStr } from '../../../shared/hooks/useToday'

const EMPTY_FACTS: DoseFacts = { taken: [], states: [] }

export const supplementSchedulesQuery = () => queryOptions({
  queryKey: qk.supplements.schedules(),
  queryFn: fetchSupplementSchedules,
  staleTime: STALE.default,
})

export function useSupplementSchedules() {
  return useQuery(supplementSchedulesQuery())
}

/** One schedule by id (the popup loads its own row, never a list's copy). */
export function useSupplementSchedule(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.supplements.schedule(id ?? ''),
    queryFn: () => fetchSupplementSchedule(id!),
    enabled: !!id,
    staleTime: STALE.short,
  })
}

/** Taken doses and dose states from `from` to `to` (shared options: the Diary reads the day before ahead with them). */
export const doseFactsQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.supplements.facts(from, to),
  queryFn: () => fetchDoseFacts(from, to),
  staleTime: STALE.live,
})

export function useDoseFacts(from: string, to: string, enabled = true) {
  return useQuery({ ...doseFactsQuery(from, to), enabled })
}

/** The home clock, read again every minute while `live` ("due 2 h ago" moves on). */
export function useLocalNow(live = true): LocalNow {
  return localNow(useNow(live, 60_000))
}

/** One day's doses with their states (supplementDoses.dosesOn), and the schedules. The day's facts are read only
 *  for an account that has schedules (one with none never asks for them), and as soon as that is known: with the
 *  schedules in memory — also the device's kept copy, while it is read again — they go out beside the schedules'
 *  own read, never after it. Only a device that knows nothing yet waits one answer. */
export function useSupplementDoses(date: string) {
  const schedules = useSupplementSchedules()
  const facts = useDoseFacts(date, date, (schedules.data?.length ?? 0) > 0)
  const now = useLocalNow(date === todayStr())
  const doses = useMemo(
    () => dosesOn(schedules.data ?? [], date, facts.data ?? EMPTY_FACTS, now),
    [schedules.data, facts.data, date, now],
  )
  return {
    doses, schedules: schedules.data ?? [], now,
    isLoading: schedules.isLoading || facts.isLoading,
    isError: schedules.isError || facts.isError,
    refetch: () => Promise.all([schedules.refetch(), facts.refetch()]),
  }
}

/** "Last 28 days: 26 taken · 1 skipped · 1 missed" for one schedule. */
export function useDoseHistory(schedule: SupplementSchedule | null | undefined): DoseHistory | null {
  const today = useTodayStr()
  const facts = useDoseFacts(shiftDateStr(today, -27), today, !!schedule)
  const now = useLocalNow(false)
  return useMemo(
    () => (schedule && facts.data ? doseHistory(schedule, facts.data, now) : null),
    [schedule, facts.data, now],
  )
}

/** What is left of each counted stock (only schedules that keep one). */
export function useSupplementStock(schedules: readonly SupplementSchedule[]): Map<string, StockLeft> {
  const counted = schedules.filter(s => s.stock_amount != null && s.stock_set_at)
  const results = useQueries({
    queries: counted.map(s => ({
      queryKey: qk.supplements.stockLines(s.id, s.stock_set_at!),
      queryFn: () => fetchStockLines(s.id, s.stock_set_at!),
      staleTime: STALE.default,
    })),
  })
  const today = useTodayStr()
  const out = new Map<string, StockLeft>()
  counted.forEach((s, i) => {
    const lines = results[i]?.data
    const left = lines == null ? null : stockLeft(s, lines, today)
    if (left) out.set(s.id, left)
  })
  return out
}

// ── Writes ──────────────────────────────────────────────────────────────────
// A dose answers the tap: what was asked goes into the cached facts before its request, the write's own answer takes its
// place, and a write that fails takes back only its own dose. The background refresh follows (THEME §10).

/** Every write of a dose changes FACTS on its tap; this is how one that does it itself says so (useMutationWithFeedback). */
export const DOSE_WRITE = { instant: FACTS[0] }

/** Shows a snooze on the tap; answers how to take exactly that back. */
async function showSnooze(qc: QueryClient, d: Dose, until: string): Promise<() => void> {
  await qc.cancelQueries({ queryKey: FACTS })
  const was = qc.getQueriesData<DoseFacts>({ queryKey: FACTS }).flatMap(([, f]) => f?.states ?? []).find(s => sameDose(s, d))
  const show = (snoozed_until: string | null) => patchFacts(qc, d.date, f => withState(f, d, { snoozed_until }))
  show(until)
  return () => show(was?.snoozed_until ?? null)
}

/** Doses tapped one after another: nothing is read again until the last write is in (an earlier answer would take a tap
 *  off the screen), and then everything any of them changed. */
export const whenLast = (qc: QueryClient, ...own: (InvalidationGroup | QueryKey)[]) => () => dueNow(qc, FACTS, own)

type DoseVars = DosesTap | { dose: Dose } | Dose | readonly TakenDose[]
const keysAsked = (v: DoseVars): string[] =>
  ('doses' in v ? v.doses.map(doseKey) : 'dose' in v ? [v.dose.key] : 'key' in v ? [v.key] : v.map(lineKey))

/** The doses (by key) with a write on its way: their mark is a shade lighter until it is stored. */
export function useDosesSaving(): ReadonlySet<string> {
  const asked = useMutationState({
    filters: { status: 'pending', predicate: m => m.meta?.instant === DOSE_WRITE.instant }, select: m => keysAsked(m.state.variables as DoseVars),
  })
  return useMemo(() => new Set(asked.flat()), [asked])
}

/** Takes doses' lines off the screen at once — the doses are open again, the day's food is without them; answers how to
 *  put them back. */
export async function dropLines(qc: QueryClient, lines: readonly TakenDose[]): Promise<() => void> {
  await Promise.all([FACTS, DAYS_FOOD].map(queryKey => qc.cancelQueries({ queryKey })))
  const ids = new Set(lines.map(l => l.id))
  const show = (on: boolean) => lines.forEach(l =>
    patchFacts(qc, l.date, f => ({ ...f, taken: [...f.taken.filter(t => t.id !== l.id), ...(on ? [l] : [])] })))
  show(false)
  const food = shown(qc, DAYS_FOOD, () => dropFromDays(qc, ids))
  return () => { show(true); food.undo() }
}

export function useSaveSupplementSchedule() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'save_supplement_schedule',
    successMessage: (row: SupplementSchedule, v: { input: SupplementScheduleInput; id?: string }) =>
      v.id ? `${row.title} saved` : `${row.title} scheduled`,
    mutationFn: ({ input, id }: { input: SupplementScheduleInput; id?: string }) => saveSupplementSchedule(input, id),
    onSuccess: row => putRowsInCache(qc, qk.supplements.all, [row]),
    invalidates: [qk.supplements.all],
  })
}

/** THE schedule delete: asks, deletes (its dose states go with it; its taken
 *  lines stay in the diary), "Kreatin schedule deleted · Undo". */
export function useDeleteSupplementSchedule() {
  return useRowsDelete({
    table: 'supplement_schedules', action: 'delete_supplement_schedule', invalidates: ['nutrition'], cache: qk.supplements.all,
  })
}

/** Pause or resume a schedule. A pause starts today, or tomorrow once a dose of today is taken; the days of a pause that
 *  ended before it stay days without doses (exceptAfterPause). */
export function usePauseSupplement() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'pause_supplement_schedule',
    successMessage: (row: SupplementSchedule) => (isPaused(row, todayStr()) ? pauseWords(row, todayStr()) : `${row.title} resumed`),
    mutationFn: async ({ schedule: s, resume }: { schedule: SupplementSchedule; resume: boolean }) => {
      const today = todayStr()
      if (resume) { const r = resumePause(s, today); return setSupplementPause(s.id, r.from, r.until) }
      const { taken } = await qc.fetchQuery(doseFactsQuery(today, today))
      const next = { from: pauseStartDay(s.id, taken, today), until: null }
      return setSupplementPause(s.id, next.from, next.until, exceptAfterPause(s, next, today))
    },
    onSuccess: row => putRowsInCache(qc, qk.supplements.all, [row]),
    invalidates: [qk.supplements.all],
  })
}

/** The day "+ Pause" in the schedule popup starts from (pauseStartDay), read from the history's own answer. */
export function usePauseStart(scheduleId: string | null): string {
  const today = useTodayStr()
  const { data } = useDoseFacts(shiftDateStr(today, -27), today, !!scheduleId)
  return scheduleId ? pauseStartDay(scheduleId, data?.taken ?? [], today) : today
}

/** Undo of a Take: the lines it wrote go again. */
function useUndoTake() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'undo_take_supplement',
    meta: DOSE_WRITE,
    successMessage: (_: void, lines: readonly TakenDose[]) => (lines.length === 1 ? 'Not taken' : `${lines.length} doses not taken`),
    onMutate: (lines: readonly TakenDose[]) => dropLines(qc, lines),
    mutationFn: (lines: readonly TakenDose[]) => removeTakenLines(lines.map(l => l.id)),
    onError: (_e, _lines, putBack) => putBack?.(),
    invalidates: whenLast(qc, 'nutrition'),
  })
}

/** Take one dose or several (decision 11: each writes its diary line) —
 *  "Kreatin 5 g taken · Undo". `at`: 'HH:MM' it was taken at on the dose's
 *  day; without it today's dose is taken now, another day's at its own time.
 *  Never lost (shared/outbox), as a skip and its undo: without a connection it
 *  waits on this device and is sent later, with the time of the tap. */
export function useTakeDoses() {
  const undo = useUndoTake()
  const take = useKeptWrite(keptTake, {
    root: FACTS,
    waiting: v => `${named(v.doses)} taken`,
    onStored: (lines, { doses }) => {
      const fresh = lines.filter(l => l.fresh).map(l => l.line)
      const msg = `${named(doses)} taken`
      if (fresh.length) toast.undo(msg, () => undo.mutate(fresh))
      else toast.success(msg)
    },
    onRefused: ({ doses }) => doses.forEach(d => releaseTick(doseKey(d))),
  })
  return {
    isPending: take.isPending,
    mutate: ({ doses, at }: { doses: readonly Dose[]; at?: string }) => {
      doses.forEach(d => holdTick(d.key))
      take.mutate(dosesTap(doses, at))
    },
  }
}

/** One dose, or several at once (the Diary's "3 doses not marked" → All skipped). */
const dosesOf = (v: NamedDose | readonly NamedDose[]): readonly NamedDose[] => ('scheduleId' in v ? [v] : v)
const nameOf = (doses: readonly NamedDose[]) => (doses.length === 1 ? doses[0].title : named(doses))

/** Takes a skip back (the ⋯ menu's "Not skipped", a Skip's Undo). */
export function useUnskipDose() {
  const qc = useQueryClient()
  const said = (v: DosesTap) => `${nameOf(v.doses)} not skipped`
  const unskip = useKeptWrite(keptUnskip, {
    root: FACTS, success: (_a, v) => said(v), waiting: said,
    onRefused: v => showSkipped(qc, v.doses, new Date().toISOString()),
  })
  return { isPending: unskip.isPending, mutate: (v: NamedDose | readonly NamedDose[]) => unskip.mutate(dosesTap(dosesOf(v))) }
}

/** Skip a dose — "Kreatin skipped · Undo"; several — "3 supplements skipped · Undo". */
export function useSkipDose() {
  const qc = useQueryClient()
  const unskip = useUnskipDose()
  const said = (v: DosesTap) => `${nameOf(v.doses)} skipped`
  const skip = useKeptWrite(keptSkip, {
    root: FACTS, waiting: said,
    onStored: (_a, v) => toast.undo(said(v), () => unskip.mutate(v.doses)),
    onRefused: v => showSkipped(qc, v.doses, null),
  })
  return { isPending: skip.isPending, mutate: (v: NamedDose | readonly NamedDose[]) => skip.mutate(dosesTap(dosesOf(v))) }
}

/** Snooze: no reminder for `minutes` (an hour by default), then one again. */
export function useSnoozeDose() {
  const qc = useQueryClient()
  const untilOf = (minutes = 60) => new Date(Date.now() + minutes * 60_000).toISOString()
  return useMutationWithFeedback({
    action: 'snooze_supplement',
    meta: DOSE_WRITE,
    successMessage: (until: string, v: { dose: Dose; minutes?: number }) => {
      const t = new Date(until)
      return `${v.dose.title}: reminder again at ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
    },
    onMutate: ({ dose, minutes }: { dose: Dose; minutes?: number }) => showSnooze(qc, dose, untilOf(minutes)),
    mutationFn: async ({ dose, minutes }: { dose: Dose; minutes?: number }) => {
      const until = untilOf(minutes)
      await setDoseState(refOf(dose), { snoozed_until: until })
      return until
    },
    onError: (_e, _v, back) => back?.(),
    invalidates: whenLast(qc, qk.supplements.all),
  })
}
