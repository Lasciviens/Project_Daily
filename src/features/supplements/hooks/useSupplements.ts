import { useMemo } from 'react'
import { queryOptions, useMutationState, useQueries, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk, STALE, type InvalidationGroup } from '../../../shared/query'
import { putRowsInCache } from '../../../shared/query/cachePatch'
import { shown } from '../../../shared/query/instantWrites'
import { holdTick, releaseTick } from '../../../shared/hooks/useTickHold'
import { toast } from '../../../app/store'
import { shiftDateStr, todayStr } from '../../../shared/utils/dateUtils'
import { useNow } from '../../home/hooks/useNow'
import { DAYS_FOOD, dropFromDays } from '../../daily/dayCache'
import {
  countTakenSince, fetchDoseFacts, fetchSupplementSchedule, fetchSupplementSchedules, removeTakenLines, saveSupplementSchedule,
  setDoseState, setSupplementPause, takeDose, type DoseRef, type SupplementScheduleInput,
} from '../api/supplementsApi'
import {
  doseHistory, dosesOn, hhmm, isPaused, localNow, stockLeft, takenAtFor,
  type Dose, type DoseFacts, type DoseHistory, type DoseState, type LocalNow, type StockLeft, type SupplementSchedule, type TakenDose,
} from '../supplementDoses'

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
  const today = todayStr()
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
      queryKey: qk.supplements.stock(s.id, s.stock_set_at!),
      queryFn: () => countTakenSince(s.id, s.stock_set_at!),
      staleTime: STALE.default,
    })),
  })
  const today = todayStr()
  const out = new Map<string, StockLeft>()
  counted.forEach((s, i) => {
    const n = results[i]?.data
    const left = n == null ? null : stockLeft(s, n, today)
    if (left) out.set(s.id, left)
  })
  return out
}

// ── Writes ──────────────────────────────────────────────────────────────────
// A dose answers the tap: what was asked goes into the cached facts before its request, the write's own answer takes its
// place, and a write that fails takes back only its own dose. The background refresh follows (THEME §10).

const FACTS = [...qk.supplements.all, 'facts']
export const DOSE_WRITE = [...qk.supplements.all, 'write']

/** Puts a change into every cached range of taken doses / states holding `date`. */
function patchFacts(qc: QueryClient, date: string, fn: (f: DoseFacts) => DoseFacts) {
  for (const [key, data] of qc.getQueriesData<DoseFacts>({ queryKey: FACTS })) {
    const [, , from, to] = key as readonly unknown[]
    if (data && typeof from === 'string' && typeof to === 'string' && from <= date && date <= to) qc.setQueryData(key, fn(data))
  }
}

const refOf = (d: Pick<Dose, 'scheduleId' | 'date' | 'time'>): DoseRef => ({ scheduleId: d.scheduleId, date: d.date, time: d.time })
const sameDose = (s: DoseState, d: DoseRef) => s.schedule_id === d.scheduleId && s.dose_date === d.date && hhmm(s.dose_time) === hhmm(d.time)
const named = (doses: readonly Pick<Dose, 'title' | 'label'>[]) =>
  doses.length === 1 ? `${doses[0].title} ${doses[0].label}` : `${doses.length} supplements`

/** The facts with one dose's state changed (a new state row when it had none). */
function withState(f: DoseFacts, d: DoseRef, patch: Partial<DoseState>): DoseFacts {
  const states = f.states.some(s => sameDose(s, d))
    ? f.states.map(s => (sameDose(s, d) ? { ...s, ...patch } : s))
    : [...f.states, { schedule_id: d.scheduleId, dose_date: d.date, dose_time: d.time, skipped_at: null, snoozed_until: null, last_reminded_at: null, reminders_sent: 0, ...patch }]
  return { ...f, states }
}

/** Shows a skip, its undo or a snooze on the tap; answers how to take exactly that back. */
async function askState(qc: QueryClient, doses: readonly Dose[], patch: Partial<Pick<DoseState, 'skipped_at' | 'snoozed_until'>>): Promise<() => void> {
  await qc.cancelQueries({ queryKey: FACTS })
  const states = qc.getQueriesData<DoseFacts>({ queryKey: FACTS }).flatMap(([, f]) => f?.states ?? [])
  const undo = doses.map(d => {
    const was = states.find(s => sameDose(s, refOf(d)))
    patchFacts(qc, d.date, f => withState(f, refOf(d), patch))
    return () => patchFacts(qc, d.date, f => withState(f, refOf(d), {
      ...('skipped_at' in patch && { skipped_at: was?.skipped_at ?? null }),
      ...('snoozed_until' in patch && { snoozed_until: was?.snoozed_until ?? null }),
    }))
  })
  return () => undo.forEach(back => back())
}

/** Doses tapped one after another: nothing is read again until the last write is in (an earlier answer would take a tap
 *  off the screen), and then everything any of them changed. */
let changed: (InvalidationGroup | QueryKey)[] = []
export const whenLast = (qc: QueryClient, ...own: typeof changed) => () => {
  changed = [...new Set([...changed, ...own])]
  if (qc.isMutating({ mutationKey: DOSE_WRITE }) > 1) return []
  const all = changed
  changed = []
  return all
}

type DoseVars = Dose | readonly Dose[] | readonly TakenDose[] | { doses: readonly Dose[] } | { dose: Dose }
const keysAsked = (v: DoseVars): string[] =>
  ('doses' in v ? v.doses : 'dose' in v ? [v.dose] : 'key' in v ? [v] : v)
    .map(d => ('key' in d ? d.key : `${d.supplement_schedule_id}|${d.date}|${hhmm(d.dose_time)}`))

/** The doses (by key) with a write on its way: their mark is a shade lighter until it is stored. */
export function useDosesSaving(): ReadonlySet<string> {
  const asked = useMutationState({
    filters: { mutationKey: DOSE_WRITE, status: 'pending' }, select: m => keysAsked(m.state.variables as DoseVars),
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

export function usePauseSupplement() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'pause_supplement_schedule',
    successMessage: (row: SupplementSchedule) => (isPaused(row, todayStr()) ? `${row.title} paused` : `${row.title} resumed`),
    mutationFn: ({ id, from, until }: { id: string; from: string | null; until: string | null }) => setSupplementPause(id, from, until),
    onSuccess: row => putRowsInCache(qc, qk.supplements.all, [row]),
    invalidates: [qk.supplements.all],
  })
}

/** Undo of a Take: the lines it wrote go again. */
function useUndoTake() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'undo_take_supplement',
    mutationKey: DOSE_WRITE,
    successMessage: (_: void, lines: readonly TakenDose[]) => (lines.length === 1 ? 'Not taken' : `${lines.length} doses not taken`),
    onMutate: (lines: readonly TakenDose[]) => dropLines(qc, lines),
    mutationFn: (lines: readonly TakenDose[]) => removeTakenLines(lines.map(l => l.id)),
    onError: (_e, _lines, putBack) => putBack?.(),
    invalidates: whenLast(qc, 'nutrition'),
  })
}

/** The id of a dose's line from the tap until its own is stored: nothing in the diary to delete yet. */
const askedId = (d: Pick<Dose, 'key'>) => `asked:${d.key}`
export const lineOf = (d: Dose, id: string, takenAt: string | null): TakenDose =>
  ({ id, supplement_schedule_id: d.scheduleId, date: d.date, dose_time: d.time, created_at: takenAt ?? new Date().toISOString() })

/** Take one dose or several (decision 11: each writes its diary line) —
 *  "Kreatin 5 g taken · Undo". `at`: 'HH:MM' it was taken at on the dose's
 *  day; without it today's dose is taken now, another day's at its own time. */
export function useTakeDoses() {
  const qc = useQueryClient()
  const undo = useUndoTake()
  return useMutationWithFeedback({
    action: 'take_supplement',
    mutationKey: DOSE_WRITE,
    silent: 'the Take reports with its own Undo toast',
    onMutate: async ({ doses, at }: { doses: readonly Dose[]; at?: string }) => {
      await qc.cancelQueries({ queryKey: FACTS })
      for (const d of doses) {
        holdTick(d.key)
        patchFacts(qc, d.date, f => ({ ...f, taken: [...f.taken, lineOf(d, askedId(d), takenAtFor(d, at, todayStr()))] }))
      }
    },
    mutationFn: async ({ doses, at }: { doses: readonly Dose[]; at?: string }) => {
      const lines: { line: TakenDose; fresh: boolean }[] = []
      const today = todayStr()
      for (const d of doses) {
        const takenAt = takenAtFor(d, at, today)
        const r = await takeDose(refOf(d), takenAt)
        const line = lineOf(d, r.entryId, takenAt)
        // The stored line takes the shown one's place, dose by dose; one that was there already keeps its own time.
        patchFacts(qc, d.date, f => {
          const rest = f.taken.filter(t => t.id !== askedId(d))
          return { ...f, taken: rest.some(t => t.id === line.id) ? rest : [...rest, line] }
        })
        lines.push({ fresh: !r.already, line })
      }
      return lines
    },
    onSuccess: (lines, { doses }) => {
      const fresh = lines.filter(l => l.fresh).map(l => l.line)
      const msg = `${named(doses)} taken`
      if (fresh.length) toast.undo(msg, () => undo.mutate(fresh))
      else toast.success(msg)
    },
    onError: (_e, { doses }) => {
      const asked = new Set(doses.map(askedId))
      for (const d of doses) {
        releaseTick(d.key)
        patchFacts(qc, d.date, f => ({ ...f, taken: f.taken.filter(t => !asked.has(t.id)) }))
      }
    },
    invalidates: whenLast(qc, 'nutrition'),
  })
}

/** Takes a skip back (the ⋯ menu's "Not skipped", a Skip's Undo). */
export function useUnskipDose() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'unskip_supplement',
    mutationKey: DOSE_WRITE,
    successMessage: (_: void, v: Dose | readonly Dose[]) => { const d = dosesOf(v); return `${d.length === 1 ? d[0].title : named(d)} not skipped` },
    onMutate: (v: Dose | readonly Dose[]) => askState(qc, dosesOf(v), { skipped_at: null }),
    mutationFn: async (v: Dose | readonly Dose[]) => { for (const d of dosesOf(v)) await setDoseState(refOf(d), { skipped_at: null }) },
    onError: (_e, _v, back) => back?.(),
    invalidates: whenLast(qc, qk.supplements.all),
  })
}

/** One dose, or several at once (the Diary's "3 doses not marked" → All skipped). */
const dosesOf = (v: Dose | readonly Dose[]): readonly Dose[] => ('scheduleId' in v ? [v as Dose] : v as readonly Dose[])

/** Skip a dose — "Kreatin skipped · Undo"; several — "3 supplements skipped · Undo". */
export function useSkipDose() {
  const qc = useQueryClient()
  const unskip = useUnskipDose()
  return useMutationWithFeedback({
    action: 'skip_supplement',
    mutationKey: DOSE_WRITE,
    silent: 'the Skip reports with its own Undo toast',
    onMutate: (v: Dose | readonly Dose[]) => askState(qc, dosesOf(v), { skipped_at: new Date().toISOString() }),
    mutationFn: async (v: Dose | readonly Dose[]) => {
      const at = new Date().toISOString()
      for (const d of dosesOf(v)) await setDoseState(refOf(d), { skipped_at: at })
    },
    onSuccess: (_, v) => {
      const doses = dosesOf(v)
      toast.undo(`${doses.length === 1 ? doses[0].title : named(doses)} skipped`, () => unskip.mutate(doses))
    },
    onError: (_e, _v, back) => back?.(),
    // A skipped dose archives its reminder notice (217's trigger): the bell refreshes too.
    invalidates: whenLast(qc, qk.supplements.all, qk.notifications.all),
  })
}

/** Snooze: no reminder for `minutes` (an hour by default), then one again. */
export function useSnoozeDose() {
  const qc = useQueryClient()
  const untilOf = (minutes = 60) => new Date(Date.now() + minutes * 60_000).toISOString()
  return useMutationWithFeedback({
    action: 'snooze_supplement',
    mutationKey: DOSE_WRITE,
    successMessage: (until: string, v: { dose: Dose; minutes?: number }) => {
      const t = new Date(until)
      return `${v.dose.title}: reminder again at ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
    },
    onMutate: ({ dose, minutes }: { dose: Dose; minutes?: number }) => askState(qc, [dose], { snoozed_until: untilOf(minutes) }),
    mutationFn: async ({ dose, minutes }: { dose: Dose; minutes?: number }) => {
      const until = untilOf(minutes)
      await setDoseState(refOf(dose), { snoozed_until: until })
      return until
    },
    onError: (_e, _v, back) => back?.(),
    invalidates: whenLast(qc, qk.supplements.all),
  })
}
