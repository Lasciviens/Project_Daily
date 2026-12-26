import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../shared/query'
import type { DoseRef } from './api/supplementsApi'
import { hhmm, keyOf, type Dose, type DoseFacts, type DoseState, type TakenDose } from './supplementDoses'

// The cached dose facts (qk.supplements.facts), changed on a tap.

export const FACTS = [...qk.supplements.all, 'facts']

/** Puts a change into every cached range of taken doses / states holding `date`; one that changes nothing writes nothing. */
export function patchFacts(qc: QueryClient, date: string, fn: (f: DoseFacts) => DoseFacts) {
  for (const [key, data] of qc.getQueriesData<DoseFacts>({ queryKey: FACTS })) {
    const [, , from, to] = key as readonly unknown[]
    if (!data || typeof from !== 'string' || typeof to !== 'string' || from > date || date > to) continue
    const next = fn(data)
    if (next !== data) qc.setQueryData(key, next)
  }
}

export const refOf = (d: DoseRef): DoseRef => ({ scheduleId: d.scheduleId, date: d.date, time: d.time })
export const sameDose = (s: DoseState, d: DoseRef) => s.schedule_id === d.scheduleId && s.dose_date === d.date && hhmm(s.dose_time) === hhmm(d.time)

/** The facts with one dose's state changed (a new state row when it had none). */
export function withState(f: DoseFacts, d: DoseRef, patch: Partial<DoseState>): DoseFacts {
  const states = f.states.some(s => sameDose(s, d))
    ? f.states.map(s => (sameDose(s, d) ? { ...s, ...patch } : s))
    : [...f.states, { schedule_id: d.scheduleId, dose_date: d.date, dose_time: d.time, skipped_at: null, snoozed_until: null, last_reminded_at: null, reminders_sent: 0, ...patch }]
  return { ...f, states }
}

/** The id of a dose's line from the tap until its own is stored: nothing in the diary to delete yet. */
export const askedId = (key: string) => `asked:${key}`
/** Taken here and not stored yet. */
export const isAsked = (d: Pick<Dose, 'key' | 'entryId'>) => d.entryId === askedId(d.key)

export const lineOf = (d: DoseRef, id: string, takenAt: string | null): TakenDose =>
  ({ id, supplement_schedule_id: d.scheduleId, date: d.date, dose_time: d.time, created_at: takenAt ?? new Date().toISOString() })
export const lineKey = (l: Pick<TakenDose, 'supplement_schedule_id' | 'date' | 'dose_time'>) => keyOf(l.supplement_schedule_id, l.date, l.dose_time)
