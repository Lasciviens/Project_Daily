import { startOfMonth, endOfMonth } from 'date-fns'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { Button, KeepRoom } from '../../../shared/ui'
import { HappenedList, type HappenedListRow } from '../../diary/components/HappenedList'
import { useMonthLines } from '../hooks/useMonthLines'
import { happenedRows } from '../monthHappened'
import { MONTH_KIND, type MonthKind } from '../monthLines'

/** The kinds this part lists (the Day plan above it already has the day's tasks, slots and planned sessions). */
const KINDS: readonly MonthKind[] = ['training', 'media', 'money']

/**
 * The picked day's "What happened" beside Personal → Month (owner, 11.12.2026: "if there is a dot on calendar it
 * should also be on side so i see what i have done that day."): what the day's cell shows that its Day plan has no
 * row for — films and episodes watched, money spent or refunded, workouts no plan covered and every Strava activity
 * (monthHappened.happenedRows). From the calendar's own month reads (useMonthLines with the same keys — no read of
 * its own), following the same checkboxes (`hidden`). Each row opens its thing. Nothing to list: no part. While the
 * reads come it keeps the room the day's part took last time on this device (KeepRoom, as DayAgenda does), none at
 * first — nothing under it moves when it lands.
 */
export function MonthDayHappened({ date, hidden }: { date: Date; hidden: readonly MonthKind[] }) {
  const from = formatLocalDate(startOfMonth(date))
  const to = formatLocalDate(endOfMonth(date))
  const day = formatLocalDate(date)
  const lines = useMonthLines(from, to, hidden)

  const shown = KINDS.filter(k => !hidden.includes(k))
  const failed = lines.failed.filter(k => shown.includes(k))
  const landed = shown.every(k => lines.answered[k as Exclude<MonthKind, 'tasks'>])
  const rows: HappenedListRow[] = landed ? happenedRows(lines.happenedOn(day)).map(r => ({
    key: r.key, when: r.when, mark: r.emoji, markLabel: r.what, title: r.title, detail: r.detail, open: r.open, part: r.part, span: r.span,
  })) : []

  const loading = shown.length > 0 && !landed
  return (
    // One room key for the part (never one per picked day: the layout store holds 120, and a key per day pushed out
    // the other screens' rooms) — the last picked day's room stands in while the next loads.
    <KeepRoom ids="dailyMonthDay" remember={!failed.length} loading={loading} first="none" skeleton={<div aria-hidden />}>
      {shown.length > 0 && (rows.length > 0 || failed.length > 0) && <Happened rows={rows} failed={failed} retry={lines.retry} />}
    </KeepRoom>
  )
}

function Happened({ rows, failed, retry }: { rows: HappenedListRow[]; failed: MonthKind[]; retry: () => void }) {
  return (
    <section aria-label="What happened" className="border-t border-line px-4 pb-3 pt-3 sm:px-5">
      <h2 className="section-label mb-1 px-1">What happened</h2>
      {rows.length > 0 && <div className="px-1"><HappenedList rows={rows} /></div>}
      {failed.length > 0 && (
        <p role="alert" className="flex min-h-9 items-center gap-1 px-1 text-meta text-fg-muted">
          Couldn&apos;t load: {failed.map(k => MONTH_KIND[k].label).join(', ')}
          <Button size="sm" variant="ghost" tip="Try again — read the month again" onClick={retry}>Try again</Button>
        </p>
      )}
    </section>
  )
}
