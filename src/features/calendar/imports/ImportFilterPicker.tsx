// The Day plan's and the month's iPhone filter (docs/features/icloud-import.md §8). A file of its own: the dropdown
// (FieldSelect, Headless UI's Listbox) stays out of every list that only draws the mark.
import { ChevronDown } from 'lucide-react'
import { MarkIcon } from '../../../shared/components/plan-modal/FieldMark'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { cx, Truncate } from '../../../shared/ui'
import { CalendarDot } from './ImportMark'
import type { ImportFilter } from './importCardRules'
import { useImportFilter } from './useImportMarks'

/**
 * The Day plan's and the month's filter (D10, owner: "something that can be filtered"): which iPhone calendars show —
 * all, not the shared ones, only the shared ones, one calendar, or none. One compact dropdown (THEME §8's FieldSelect),
 * one choice per device shared by both places; nothing when no picked calendar has items. A view rule (useImportView):
 * the app's own items always show and no read changes.
 */
export function ImportFilterPicker({ className }: { className?: string }) {
  const { filter, set, choices } = useImportFilter()
  if (choices.length <= 2) return null
  const shown = choices.find(c => c.value === filter) ?? choices[0]
  const options: FieldChoice<ImportFilter>[] = choices.map(c => ({
    value: c.value, label: c.label, hint: c.hint,
    icon: c.value.startsWith('cal:') ? <CalendarDot color={c.color ?? null} className="mx-1" /> : undefined,
  }))
  return (
    <FieldSelect label="iPhone calendars" value={filter} options={options} onChange={set} spoken={shown.label}
      buttonClassName={cx('btn-ghost btn-sm min-w-0 max-w-[11rem] gap-1 !px-2 data-[open]:bg-surface-hover', filter !== 'all' ? 'text-fg' : 'text-fg-muted', className)}>
      {() => (
        <>
          <span aria-hidden className="inline-flex h-3.5 w-3.5 shrink-0"><MarkIcon goes="apple" tint="bg-current" /></span>
          <Truncate className="min-w-0">{shown.short}</Truncate>
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
        </>
      )}
    </FieldSelect>
  )
}
