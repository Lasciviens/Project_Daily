import { format, startOfMonth, endOfMonth } from 'date-fns'
import { Button } from '../../../shared/ui'
import { useEntityModal } from '../../../shared/modals'
import { HappenedList, type HappenedListRow } from '../../diary/components/HappenedList'
import { useMonthLines } from '../hooks/useMonthLines'
import { happenedRows, type HappenedOpen } from '../monthHappened'
import { MONTH_KIND, type MonthKind } from '../monthLines'

/** The kinds this part lists (the Day plan above it already has the day's tasks, slots and planned sessions). */
const KINDS: readonly MonthKind[] = ['training', 'media', 'money']

/**
 * The picked day's "What happened" beside Personal → Month (owner, 11.12.2026: "if there is a dot on calendar it
 * should also be on side so i see what i have done that day."): what the day's cell shows that its Day plan has no
 * row for — films and episodes watched, money spent or refunded, workouts and Strava activities no plan covered
 * (monthHappened.happenedRows). From the calendar's own month reads (useMonthLines with the same keys — no read of
 * its own), following the same checkboxes (`hidden`). Each row opens its thing. Nothing to list: no part.
 */
export function MonthDayHappened({ date, hidden }: { date: Date; hidden: readonly MonthKind[] }) {
  const from = format(startOfMonth(date), 'yyyy-MM-dd')
  const to = format(endOfMonth(date), 'yyyy-MM-dd')
  const day = format(date, 'yyyy-MM-dd')
  const lines = useMonthLines(from, to, hidden)
  const modal = useEntityModal()

  const shown = KINDS.filter(k => !hidden.includes(k))
  const failed = lines.failed.filter(k => shown.includes(k))
  const landed = shown.every(k => lines.answered[k as Exclude<MonthKind, 'tasks'>])
  if (!shown.length || !landed) return null

  const open = (o: HappenedOpen) => {
    if (o.kind === 'media') modal.open({ kind: 'media', tmdbId: o.tmdbId, mediaType: o.mediaType })
    else if (o.kind === 'shop-item') modal.open({ kind: 'shop-item', id: o.id })
    else modal.open({ kind: 'training-session', workoutId: o.id })
  }
  const rows: HappenedListRow[] = happenedRows(lines.happenedOn(day)).map(r => ({
    key: r.key, when: r.when, mark: r.emoji, markLabel: r.what, title: r.title, detail: r.detail,
    ...(r.open ? { onOpen: () => open(r.open!), openTip: `Open ${r.title}${r.detail ? ` · ${r.detail}` : ''}` } : {}),
  }))
  if (!rows.length && !failed.length) return null

  return (
    <section aria-label="What happened" className="border-t border-line px-4 pb-3 pt-3 sm:px-5">
      <h2 className="section-label mb-1 px-1">What happened</h2>
      {rows.length > 0 && <div className="px-1"><HappenedList rows={rows} /></div>}
      {failed.length > 0 && (
        <p role="alert" className="flex min-h-9 items-center gap-1 px-1 text-meta text-fg-muted">
          Couldn&apos;t load: {failed.map(k => MONTH_KIND[k].label).join(', ')}
          <Button size="sm" variant="ghost" tip="Try again — read the month again" onClick={lines.retry}>Try again</Button>
        </p>
      )}
    </section>
  )
}
