import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, SegmentedControl } from '../../../shared/ui'
import { UnsavedRows, useUnsavedRows } from '../../../shared/modals/unsavedRows'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { useDeleteImportantDate, useSaveImportantDate } from '../hooks/useImportantDateWrites'
import { DATE_EMOJI, type DateKind } from '../dateRules'
import { draftInput, draftOf, draftProblem, type DateDraft } from '../dateDraft'
import { NAME_MAX, NOTE_MAX, REMIND_DAYS, type ImportantDate } from '../types'
import { Select } from '../../../shared/components/Select'
import { GiftIdea } from './GiftIdea'

const KINDS: { value: DateKind; label: string; tip?: string }[] = [
  { value: 'birthday', label: 'Birthday' },
  { value: 'anniversary', label: 'Anniversary' },
  { value: 'other', label: 'Other', tip: 'Other — any day that comes back every year' },
]
const WHO: Record<DateKind, string> = { birthday: 'e.g. Ola Nordmann', anniversary: 'e.g. Our wedding', other: 'e.g. Name day' }
const REMIND_LABEL: Record<number, string> = { 0: 'Same day', 1: '1 day', 3: '3 days', 7: '7 days', 14: '14 days' }
const REMIND_TIP: Record<number, string> = { 0: 'Same day — on the day itself', 1: '1 day before', 3: '3 days before', 7: '7 days before', 14: '14 days before' }
const pad = (n: number) => String(n).padStart(2, '0')
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

/** Adds an important date, or edits one (`date`). Mounted once per opening, so a background refetch never re-seeds it. */
export function ImportantDateSheet({ date, onClose }: { date: ImportantDate | null; onClose: () => void }) {
  const today = useTodayStr()
  const save = useSaveImportantDate()
  const remove = useDeleteImportantDate()
  const [draft, setDraft] = useState<DateDraft>(() => draftOf(date))
  const set = (patch: Partial<DateDraft>) => setDraft(d => ({ ...d, ...patch }))
  const gift = useUnsavedRows()
  const typed = useDirty(draft)
  const busy = save.isPending || remove.busy
  const close = useGuardedClose((typed || gift.unsaved) && !busy, onClose)
  // A gift idea typed and not sent would go with the popup: the save says so first.
  const missing = draftProblem(draft, today) ?? (gift.unsaved ? { field: 'gift', text: 'Send the gift idea, or clear it' } : null)
  const problem = useFormProblem(missing?.text ?? null)
  const bad = (field: string) => (!!problem.shown && missing?.field === field) || undefined

  function submit() {
    if (busy || !problem.check()) return
    if (date && !typed) { onClose(); return }
    save.mutate({ id: date?.id, input: draftInput(draft) }, { onSuccess: onClose })
  }

  async function del() {
    if (!date) return
    const result = await remove.run([date.id], { title: `Delete “${date.name}”?`, done: 'Date deleted' })
    if (result === 'deleted' || result === 'gone') onClose()
  }

  const toggle = (n: number) => set({ remind: draft.remind.includes(n) ? draft.remind.filter(x => x !== n) : [...draft.remind, n] })

  return (
    <ModalShell
      onClose={close}
      onSubmit={submit}
      size="sm"
      title={date ? 'Edit date' : 'New date'}
      dismissible={!busy}
      footer={
        <FormFooter onCancel={close} onDelete={date ? () => { void del() } : undefined} deleteLabel="Delete date" busy={busy} problem={problem.shown}>
          <Button variant="primary" loading={save.isPending} onClick={submit}>{date ? 'Save' : 'Add'}</Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        <SegmentedControl<DateKind> fullWidth size="sm" label="Kind" value={draft.kind} onChange={kind => set({ kind })}
          options={KINDS.map(k => ({ value: k.value, tip: k.tip ?? k.label, label: <><span aria-hidden className="mr-1">{DATE_EMOJI[k.value]}</span>{k.label}</> }))} />
        <label className="flex flex-col gap-1">
          <span className="field-label">Name</span>
          <input value={draft.name} onChange={e => set({ name: e.target.value })} maxLength={NAME_MAX} className="input w-full" placeholder={WHO[draft.kind]}
            autoFocus={!date} data-autofocus={!date || undefined} aria-invalid={bad('name')} />
        </label>
        {/* Day, month and the year only when known — so not the date picker, which always takes a whole date. */}
        <div className="grid grid-cols-3 gap-2">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="field-label">Day</span>
            <Select value={draft.day} onChange={e => set({ day: e.target.value })} className="select w-full tabular-nums" aria-label="Day" aria-invalid={bad('day')}>
              <option value="">DD</option>
              {range(31).map(n => <option key={n} value={String(n)}>{pad(n)}</option>)}
            </Select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="field-label">Month</span>
            <Select value={draft.month} onChange={e => set({ month: e.target.value })} className="select w-full tabular-nums" aria-label="Month" aria-invalid={bad('month')}>
              <option value="">MM</option>
              {range(12).map(n => <option key={n} value={String(n)}>{pad(n)}</option>)}
            </Select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="field-label">Year</span>
            <input value={draft.year} onChange={e => set({ year: e.target.value.replace(/\D/g, '').slice(0, 4) })} inputMode="numeric" className="input w-full tabular-nums"
              placeholder="If known" aria-invalid={bad('year')} />
          </label>
        </div>
        <div>
          <p className="field-label">Remind before</p>
          <div role="group" aria-label="Remind before" className="flex flex-wrap gap-1.5">
            {REMIND_DAYS.map(n => (
              <button key={n} type="button" aria-pressed={draft.remind.includes(n)} aria-label={REMIND_TIP[n]} title={REMIND_TIP[n]} onClick={() => toggle(n)}
                className="pill-tab !h-9 px-2.5 tabular-nums">{REMIND_LABEL[n]}</button>
            ))}
          </div>
        </div>
        <label className="flex flex-col gap-1">
          <span className="field-label">Note</span>
          <textarea value={draft.note} onChange={e => set({ note: e.target.value })} maxLength={NOTE_MAX} rows={2} className="input w-full py-2" />
        </label>
        {date && <UnsavedRows.Provider value={gift.hold}><GiftIdea name={date.name} /></UnsavedRows.Provider>}
      </div>
    </ModalShell>
  )
}
