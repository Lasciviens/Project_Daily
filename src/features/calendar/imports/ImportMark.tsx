// iPhone calendars in the app, P6 (docs/features/icloud-import.md §8): THE mark of an item that is an iPhone event —
// Apple's logo, its calendar's colour, and "Shared" when its calendar is shared (D10). One component for every place
// the item shows: the Day plan, Upcoming, Work, the task rows and the item screen. Its name and the calendar are its
// tooltip and accessible name; nothing in it is an address (the marks never carry one).
import { MarkIcon } from '../../../shared/components/plan-modal/FieldMark'
import { cx, Truncate } from '../../../shared/ui'
import { importMarkOf, importMarkWords, type ItemRefs } from '../../items/itemRules'
import type { ImportMark } from './importCardRules'
import { useImportMarks } from './useImportMarks'

/** The calendar's colour as a dot (the marks' colour is checked as #RRGGBB where it enters — importCardRules). */
export function CalendarDot({ color, className }: { color: string | null; className?: string }) {
  return <span aria-hidden className={cx('inline-block h-2 w-2 shrink-0 rounded-full', !color && 'bg-fg-faint', className)} style={color ? { backgroundColor: color } : undefined} />
}

/**
 * The mark itself. In a list: Apple's logo (in the row's muted text colour, so it stays quieter than the title) and the
 * calendar's dot, nothing more (a row stays one line on a phone) — the
 * calendar, Shared and Read-only are its tooltip and accessible name. `named` (the item screen's Calendar row): a pill
 * with the calendar's name and "Shared".
 */
export function ImportBadge({ mark, named = false, className }: { mark: ImportMark; named?: boolean; className?: string }) {
  const words = importMarkWords(mark)
  return (
    <span data-tone="neutral" title={words} aria-label={words} role="img" data-import-mark=""
      className={cx('inline-flex min-w-0 max-w-full shrink-0 items-center gap-1', named ? 'tone-pill' : 'text-fg-muted', className)}>
      <span className="inline-flex h-3 w-3 shrink-0"><MarkIcon goes="apple" tint="bg-current" /></span>
      <CalendarDot color={mark.calendarColor} />
      {named && <Truncate className="min-w-0">{mark.calendarName}</Truncate>}
      {named && mark.shared && <span aria-hidden className="shrink-0">· Shared</span>}
    </span>
  )
}

/** The mark of an item by its ids (its slot, its task, the repeat it belongs to), or nothing. */
export function ItemImportMark({ refs, named, className }: { refs: ItemRefs; named?: boolean; className?: string }) {
  const lookup = useImportMarks()
  const mark = importMarkOf(lookup, refs)
  return mark ? <ImportBadge mark={mark} named={named} className={className} /> : null
}

