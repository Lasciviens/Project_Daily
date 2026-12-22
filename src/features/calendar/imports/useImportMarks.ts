import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { entityModal } from '../../../shared/modals/useEntityModal'
import { qk, STALE } from '../../../shared/query'
import { toast } from '../../../app/store'
import { drainICloudSoon } from '../areas/appleAreas'
import { confirmImportChange, fetchImportMarks } from './importApi'
import {
  filterCalendars, filterInForce, IMPORT_FILTER_KEY, importFilterChoices, importFilterShows, marksIndex, parseImportFilter,
  type ConfirmAnswer, type ImportFilter, type ImportMark,
} from './importCardRules'
import { hiddenByImport, importMarkOf, type ImportMarkLookup, type ItemRefs } from '../../items/itemRules'
import {
  CHANGED_TEXT, inviteeQuestion, NOT_SENT_TEXT, READ_ONLY_TEXT, UNDO_SEND_TITLE,
} from '../../../shared/components/plan-modal/itemScreenWords'

// Which items are iPhone events (app_icloud_import_marks, 220) — for P6: the item screen (calendar name and colour,
// read-only, invitees, a Send waiting) and the lists (Shared and the calendar as marks; `hidden` items left out in
// the view, never in a query — NEVER_HIDES). No address is ever in a mark.

const EMPTY: ImportMark[] = []
// One index per answer, however many rows ask (P6: every list row looks its item up).
const INDEXES = new WeakMap<readonly ImportMark[], ReturnType<typeof marksIndex>>()
function indexOf(marks: readonly ImportMark[]) {
  let index = INDEXES.get(marks)
  if (!index) { index = marksIndex(marks); INDEXES.set(marks, index) }
  return index
}

/** The lookup of one answer of the marks (by slot or plan, by task). */
function lookupOf(marks: readonly ImportMark[]): ImportMarkLookup {
  return {
    markOf: (entity, id) => (id ? indexOf(marks).byEntity.get(`${entity}:${id.toLowerCase()}`) ?? null : null),
    markOfTask: taskId => (taskId ? indexOf(marks).byTask.get(taskId.toLowerCase()) ?? null : null),
  }
}

export const importMarksQuery = () => queryOptions({ queryKey: qk.icloud.importMarks(), queryFn: fetchImportMarks, staleTime: STALE.default })

export function useImportMarks(opts: { enabled?: boolean } = {}) {
  const q = useQuery({ ...importMarksQuery(), enabled: opts.enabled ?? true })
  const marks = q.data ?? EMPTY
  const lookup = useMemo(() => lookupOf(marks), [marks])
  return { ...q, marks, markOf: lookup.markOf, markOfTask: lookup.markOfTask }
}

/** D8 for a list row: the item belongs to an iPhone calendar the owner unticked — the row is left out of the view. */
export function useHiddenImport() {
  const { markOf, markOfTask } = useImportMarks()
  return useCallback((refs: ItemRefs) => hiddenByImport({ markOf, markOfTask }, refs), [markOf, markOfTask])
}

/** A read-only iPhone calendar's event (IT021): a list row doesn't offer what would change it (a move, a skip). */
export function useReadOnlyImport() {
  const { markOf, markOfTask } = useImportMarks()
  return useCallback((refs: ItemRefs) => importMarkOf({ markOf, markOfTask }, refs)?.readOnly === true, [markOf, markOfTask])
}

// ── The Day plan's and the month's filter (D10) ──────────────────────────────

// One choice per device (a view choice, as the month's kinds), shared by every place that shows it: a change in the
// Day plan's dropdown shows at once in the month's. Kept for the visit when storage is unavailable.
const filterListeners = new Set<() => void>()
let filterMemory: string | null = null
function storedFilter(): ImportFilter {
  try { return parseImportFilter(localStorage.getItem(IMPORT_FILTER_KEY) ?? filterMemory) } catch { return parseImportFilter(filterMemory) }
}
function subscribeFilter(fn: () => void) {
  filterListeners.add(fn)
  return () => { filterListeners.delete(fn) }
}

/** Which iPhone calendars the Day plan and the month show (importCardRules.ImportFilter), the choices, and the setter. */
export function useImportFilter() {
  const stored = useSyncExternalStore(subscribeFilter, storedFilter, () => 'all' as ImportFilter)
  const { marks } = useImportMarks()
  const calendars = useMemo(() => filterCalendars(marks), [marks])
  const choices = useMemo(() => importFilterChoices(calendars), [calendars])
  const set = useCallback((f: ImportFilter) => {
    filterMemory = f
    try { localStorage.setItem(IMPORT_FILTER_KEY, f) } catch { /* storage unavailable: kept for this visit */ }
    filterListeners.forEach(fn => fn())
  }, [])
  return { filter: filterInForce(stored, calendars), set, choices, calendars }
}

/** The Day plan's and the month's view rule: D8's `hidden`, then the filter — over what was read, never a query. */
export function useImportView() {
  const { markOf, markOfTask } = useImportMarks()
  const { filter } = useImportFilter()
  return useCallback((refs: ItemRefs) => {
    const m = importMarkOf({ markOf, markOfTask }, refs)
    return !!m && (m.hidden || !importFilterShows(filter, m))
  }, [markOf, markOfTask, filter])
}

// ── D11: the owner's Send ────────────────────────────────────────────────────

// `dropped` covers an edit (the iPhone's version comes back) and an Undo not put back (the item stays in the app only);
// an Undo of an invited event waiting to be put back is found by the confirm (220), so it never reads `not_needed`.
// `changed` is said by the caller, which asks again (useImportSend).
const CONFIRM_TEXT: Record<ConfirmAnswer, string | undefined> = {
  confirmed: 'Sending · iCloud tells the invitees',
  dropped: 'Not sent · nothing changes on the iPhone',
  not_needed: 'No invitees on this event · nothing to confirm',
  nothing: 'Nothing waits to be sent',
  changed: undefined,
}

/** D11: the owner's Send (or Don't send) for the change waiting on an event with invitees (useImportSend). */
export function useConfirmImportChange() {
  return useMutationWithFeedback({
    action: 'icloud_import_confirm',
    mutationFn: confirmImportChange,
    successMessage: (r: ConfirmAnswer) => CONFIRM_TEXT[r],
    invalidates: [qk.icloud.importMarks(), qk.icloud.status()],
  })
}

/** A Send left for later: the item's own line ("Waiting for your Send") keeps it. */
export const WAITS_TEXT = 'Not sent yet · the item shows it with Send'
const ANSWER_AGAIN = 'Check it and answer again.'

/** A change refused because what waits couldn't be read (an invited event, or marks never read): nothing changed. */
export const UNCHECKED_TEXT = "Couldn't check what waits · nothing changed · try again"

export type SendOutcome = 'done' | 'kept' | 'refused' | 'failed'

/**
 * D11 on every way in (guardian review, 08.12.2026): what the owner is asked about is what waits NOW — the marks are
 * read again (never the cached copy) before the question and before the confirm. A change already waiting (made
 * elsewhere) is named in the question; the confirm names the queue row the marks name (`waiting`) with the
 * `requested_at` read then (`p_seen`), and a row that moved on since (`changed`) is said and asked again — a Send
 * never sweeps in a change the owner wasn't told of. A read-only calendar's event refuses every change here.
 */
export function useImportSend() {
  const qc = useQueryClient()
  const { markOf, markOfTask, data } = useImportMarks()
  const loaded = data !== undefined
  const confirm = useConfirmImportChange()

  /** The marks read now; null when the read failed (then nothing is confirmed — it waits for the item's line). */
  const fresh = useCallback(async (): Promise<ImportMarkLookup | null> => {
    try {
      return lookupOf(await qc.fetchQuery({ queryKey: qk.icloud.importMarks(), queryFn: fetchImportMarks, staleTime: 0 }))
    } catch {
      return null
    }
  }, [qc])

  /**
   * The item's mark read now. `fresh` false: the read failed and `mark` is the cached copy (null when the marks were
   * never read) — good for read-only, never for D11's question or a Send (guardian review, 08.12.2026: the question's
   * "earlier change" and its row count would come from stale data). Callers don't ask then: an edit is saved and waits
   * for the item's line (WAITS_TEXT); anything else is refused (UNCHECKED_TEXT).
   */
  const markNow = useCallback(async (refs: ItemRefs): Promise<{ mark: ImportMark | null; fresh: boolean }> => {
    const l = await fresh()
    return { mark: importMarkOf(l ?? { markOf, markOfTask }, refs), fresh: !!l }
  }, [fresh, markOf, markOfTask])

  /** The cached mark (for drawing: a read-only event's list actions aren't offered). */
  const markOfRefs = useCallback((refs: ItemRefs) => importMarkOf({ markOf, markOfTask }, refs), [markOf, markOfTask])

  /** D11's question for a change about to be made (true = Send). */
  const ask = useCallback((mark: ImportMark, title: string) => entityModal.confirm({
    title, message: inviteeQuestion(mark.invitees, { earlier: mark.confirmNeeded }),
    confirmLabel: 'Send', cancelLabel: "Don't send", destructive: false,
  }), [])

  /** One confirm of the row that waits, as read now; 'changed' when it moved on after that read. */
  const confirmNow = useCallback(async (m: ImportMark, send: boolean): Promise<ConfirmAnswer | null> => {
    if (!m.waiting) return null
    try {
      const r = await confirm.mutateAsync({ entity: m.waiting.entity, id: m.waiting.id, send, seen: m.waiting.requestedAt })
      if (r === 'confirmed') drainICloudSoon()
      return r
    } catch {
      return null
    }
  }, [confirm])

  /**
   * After the change the owner said Send to: confirm what waits now (the marks name the oldest waiting row first). `rows`:
   * how many waiting rows the question covered — 1, or 2 when it named an earlier change too (a series' day slot and
   * its plan wait as two rows); a row after those stays waiting with its line. A row that moved on asks again.
   */
  const sendWaiting = useCallback(async (refs: ItemRefs, title: string, rows = 1): Promise<ConfirmAnswer | null> => {
    let last: ConfirmAnswer | null = null
    for (let round = 0, sent = 0; round < rows + 2 && sent < rows; round++) {
      const l = await fresh()
      if (!l) { toast.warning(WAITS_TEXT); return last }
      const m = importMarkOf(l, refs)
      if (!m?.waiting) return last
      const r = await confirmNow(m, true)
      if (r !== 'changed') {
        if (r !== 'confirmed') return r
        last = r
        sent++
        continue
      }
      const again = await entityModal.confirm({
        title, message: `${CHANGED_TEXT} ${inviteeQuestion(m.invitees, { earlier: true })}`,
        confirmLabel: 'Send', cancelLabel: "Don't send", destructive: false,
      })
      if (!again) { toast.info(WAITS_TEXT); return 'changed' }
    }
    return last
  }, [fresh, confirmNow])

  /**
   * The item's mark for a change from a list, read now: null for an app item (the loaded marks don't name it — no read
   * needed). Marks not read yet are read first, so an iPhone event is never taken for an app item. 'unchecked' when
   * the read failed and the item may need D11's question (an invited event, or marks never read).
   */
  const markForChange = useCallback(async (refs: ItemRefs): Promise<ImportMark | null | 'unchecked'> => {
    if (loaded && !markOfRefs(refs)) return null
    const { mark, fresh: isFresh } = await markNow(refs)
    if (!isFresh && (!loaded || (!!mark && !mark.readOnly && mark.invitees > 0))) return 'unchecked'
    return mark
  }, [loaded, markOfRefs, markNow])

  /**
   * A change to an item from a list (move, skip …): an app item goes ahead; a read-only calendar's event is refused;
   * an invited event asks first, then confirms what waits. `change` rejects when its write failed (its mutation said
   * why). A failed read of an invited event's marks refuses (UNCHECKED_TEXT).
   */
  const run = useCallback(async (refs: ItemRefs, o: { title: string; change: () => Promise<unknown> }): Promise<SendOutcome> => {
    const mark = await markForChange(refs)
    if (mark === 'unchecked') { toast.warning(UNCHECKED_TEXT); return 'refused' }
    if (mark?.readOnly) { toast.warning(READ_ONLY_TEXT); return 'refused' }
    const invited = !!mark && mark.invitees > 0
    if (invited && !(await ask(mark, o.title))) { toast.info(NOT_SENT_TEXT); return 'kept' }
    try { await o.change() } catch { return 'failed' }
    if (invited) await sendWaiting(refs, o.title, mark.confirmNeeded ? 2 : 1)
    return 'done'
  }, [markForChange, ask, sendWaiting])

  /** The item's "Waiting for your Send" line: answers the change it showed, never one that came after. */
  const answer = useCallback(async (refs: ItemRefs, shown: ImportMark, send: boolean): Promise<void> => {
    const l = await fresh()
    if (!l) { toast.warning(`Couldn't check what waits · ${ANSWER_AGAIN.toLowerCase()}`); return }
    const m = importMarkOf(l, refs)
    if (!m?.waiting) { toast.info('Nothing waits to be sent'); return }
    // Only the row the line showed (guardian review, 08.12.2026): a line drawn without one never confirms what came since.
    if (!shown.waiting || shown.waiting.requestedAt !== m.waiting.requestedAt) { toast.warning(`${CHANGED_TEXT} ${ANSWER_AGAIN}`); return }
    if ((await confirmNow(m, send)) === 'changed') toast.warning(`${CHANGED_TEXT} ${ANSWER_AGAIN}`)
  }, [fresh, confirmNow])

  /** Undo of an invited event's delete (220: its put-back waits for a Send): asked at that moment, through the Undo. */
  const afterUndo = useCallback(async (refs: ItemRefs, title: string): Promise<void> => {
    const l = await fresh()
    const m = l ? importMarkOf(l, refs) : null
    if (!m?.waiting || m.invitees <= 0) return
    const send = await entityModal.confirm({
      title: UNDO_SEND_TITLE, message: `“${title}” · ${inviteeQuestion(m.invitees)}`,
      confirmLabel: 'Send', cancelLabel: "Don't send", destructive: false,
    })
    // Don't send: the item stays in the app only (220's confirm releases the event row).
    if ((await confirmNow(m, send)) === 'changed') toast.warning(`${CHANGED_TEXT} Answer it on the item.`)
  }, [fresh, confirmNow])

  return { markOf: markOfRefs, markNow, markForChange, ask, sendWaiting, run, answer, afterUndo, busy: confirm.isPending }
}
