import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../../shared/query'
import { fieldsOf, isDay, isUuid, sentLate, type KeptWrite, type Tap } from '../../../shared/outbox'
import { localDayOf } from '../../../shared/utils/dateUtils'
import { setDoseState, takeDose } from '../api/supplementsApi'
import { askedId, lineKey, lineOf, patchFacts, refOf, sameDose, withState } from '../doseCache'
import { keyOf, takenAtFor, type Dose, type TakenDose } from '../supplementDoses'

/** A dose as its writes need it: which one, and what it is called. */
export type NamedDose = Pick<Dose, 'scheduleId' | 'date' | 'time' | 'title' | 'label'>
/** One tap on a dose, or on several (Take all). `id` is what the tap is about: taps on one dose go in order, on others side
 *  by side. `at`: 'HH:MM' it was taken at on the dose's day. */
export interface DosesTap { id: string; doses: NamedDose[]; at?: string }

export const doseKey = (d: NamedDose) => keyOf(d.scheduleId, d.date, d.time)
export function dosesTap(doses: readonly NamedDose[], at?: string): DosesTap {
  return {
    id: doses.map(doseKey).join(),
    doses: doses.map(({ scheduleId, date, time, title, label }) => ({ scheduleId, date, time, title, label })),
    ...(at !== undefined && { at }),
  }
}

export const named = (doses: readonly Pick<Dose, 'title' | 'label'>[]) =>
  doses.length === 1 ? `${doses[0].title} ${doses[0].label}` : `${doses.length} supplements`

const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= 1000

function readDose(raw: unknown): NamedDose | null {
  const d = fieldsOf(raw, ['scheduleId', 'date', 'time', 'title', 'label'])
  return d && isUuid(d.scheduleId) && isDay(d.date) && isTime(d.time) && isText(d.title) && isText(d.label)
    ? { scheduleId: d.scheduleId, date: d.date, time: d.time, title: d.title, label: d.label } : null
}
function readDoses(raw: unknown): DosesTap | null {
  const v = fieldsOf(raw, ['id', 'doses', 'at'])
  if (!v || !Array.isArray(v.doses) || v.doses.length === 0 || v.doses.length > 60 || !(v.at === undefined || isTime(v.at))) return null
  const doses = v.doses.map(readDose)
  return doses.every(d => d !== null) ? dosesTap(doses, v.at) : null
}
const readNoTime = (raw: unknown) => { const v = readDoses(raw); return v && v.at === undefined ? v : null }

/** When a dose was taken: at the picked time, another day's at its own, today's at the tap (null: now, as it is sent). */
function takenAt(d: NamedDose, at: string | undefined, tap: Tap): string | null {
  return takenAtFor(d, at, localDayOf(tap.at) ?? '') ?? (sentLate(tap) ? tap.at : null)
}

/** Take one dose or several (useTakeDoses): `supplement_take` answers a dose that is taken already with its line. */
export const keptTake: KeptWrite<DosesTap, { line: TakenDose; fresh: boolean }[]> = {
  name: 'take_supplement',
  read: readDoses,
  label: v => named(v.doses),
  show: (qc, { doses, at }, tap) => doses.forEach(d => patchFacts(qc, d.date, f => (f.taken.some(t => lineKey(t) === doseKey(d)) ? f
    : { ...f, taken: [...f.taken, lineOf(d, askedId(doseKey(d)), takenAt(d, at, tap) ?? tap.at)] }))),
  send: async ({ doses, at }, tap) => {
    const lines: { line: TakenDose; fresh: boolean }[] = []
    for (const d of doses) {
      const when = takenAt(d, at, tap)
      const r = await takeDose(refOf(d), when)
      lines.push({ line: lineOf(d, r.entryId, when), fresh: !r.already })
    }
    return lines
  },
  // The stored line takes the shown one's place; one that was there already keeps its own time.
  after: (qc, lines) => lines.forEach(({ line }) => patchFacts(qc, line.date, f => {
    const rest = f.taken.filter(t => t.id !== askedId(lineKey(line)))
    return { ...f, taken: rest.some(t => t.id === line.id) ? rest : [...rest, line] }
  })),
  invalidates: ['nutrition'],
}

/** Shows doses as skipped at `at`, or as not skipped (null). */
export function showSkipped(qc: QueryClient, doses: readonly NamedDose[], at: string | null): void {
  for (const d of doses) {
    patchFacts(qc, d.date, f => (!!f.states.find(s => sameDose(s, d))?.skipped_at === (at !== null) ? f : withState(f, d, { skipped_at: at })))
  }
}

/** Skip one dose or several (useSkipDose). */
export const keptSkip: KeptWrite<DosesTap, void> = {
  name: 'skip_supplement',
  read: readNoTime,
  label: v => named(v.doses),
  show: (qc, { doses }, tap) => showSkipped(qc, doses, tap.at),
  send: async ({ doses }, tap) => { for (const d of doses) await setDoseState(refOf(d), { skipped_at: tap.at }) },
  // A skipped dose archives its reminder notice (217's trigger): the bell refreshes too.
  invalidates: [qk.supplements.all, qk.notifications.all],
}

/** Takes a skip back (useUnskipDose). */
export const keptUnskip: KeptWrite<DosesTap, void> = {
  name: 'unskip_supplement',
  read: readNoTime,
  label: v => named(v.doses),
  show: (qc, { doses }) => showSkipped(qc, doses, null),
  send: async ({ doses }) => { for (const d of doses) await setDoseState(refOf(d), { skipped_at: null }) },
  invalidates: [qk.supplements.all],
}
