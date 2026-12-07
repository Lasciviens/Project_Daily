// iPhone calendars in the app, P6 (docs/features/icloud-import.md §8): THE mark of an item that is an iPhone event —
// Apple's logo, its calendar's colour, and "Shared" when its calendar is shared (D10). One component for every place
// the item shows: the Day plan, Upcoming, Work, the task rows and the item screen. Its name and the calendar are its
// tooltip and accessible name; nothing in it is an address (the marks never carry one).
import { ChevronDown } from 'lucide-react'
import { MarkIcon } from '../../../shared/components/plan-modal/FieldMark'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { cx, Truncate } from '../../../shared/ui'
import { importMarkOf, importMarkWords, type ItemRefs } from '../../items/itemRules'
import type { ImportFilter, ImportMark } from './importCardRules'
import { useImportFilter, useImportMarks } from './useImportMarks'

/** The calendar's colour as a dot (the marks' colour is checked as #RRGGBB where it enters — importCardRules). */
export function CalendarDot({ color, className }: { color: string | null; className?: string }) {
  return <span aria-hidden className={cx('inline-block h-2 w-2 shrink-0 rounded-full', !color && 'bg-fg-faint', className)} style={color ? { backgroundColor: color } : undefined} />
}

/** The mark itself. `named`: the calendar's name beside it (the item screen); else the name is its tooltip. */
export function ImportBadge({ mark, named = false, className }: { mark: ImportMark; named?: boolean; className?: string }) {
  const words = importMarkWords(mark)
  return (
    <span data-tone="neutral" title={words} aria-label={words} role="img" data-import-mark=""
      className={cx('tone-pill inline-flex min-w-0 max-w-full items-center gap-1', className)}>
      <span className="inline-flex h-3 w-3 shrink-0"><MarkIcon goes="apple" /></span>
      <CalendarDot color={mark.calendarColor} />
      {named && <Truncate className="min-w-0">{mark.calendarName}</Truncate>}
      {mark.shared && <span aria-hidden className="shrink-0">Shared</span>}
    </span>
  )
}

/** The mark of an item by its ids (its slot, its task, the repeat it belongs to), or nothing. */
export function ItemImportMark({ refs, named, className }: { refs: ItemRefs; named?: boolean; className?: string }) {
  const lookup = useImportMarks()
  const mark = importMarkOf(lookup, refs)
  return mark ? <ImportBadge mark={mark} named={named} className={className} /> : null
}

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
          <span aria-hidden className="inline-flex h-3.5 w-3.5 shrink-0"><MarkIcon goes="apple" /></span>
          <Truncate className="min-w-0">{shown.short}</Truncate>
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
        </>
      )}
    </FieldSelect>
  )
}
