import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown, ChevronUp, X } from 'lucide-react'
import { Button, Skeleton, Truncate, cx } from '../../../shared/ui'
import { useListMotion } from '../../../shared/hooks/useListMotion'
import { useSeriesAnswer } from '../../calendar/imports/useSeriesAnswer'
import { useImportList } from '../../calendar/imports/useImport'
import { SERIES_UNSUPPORTED_TEXT, canAccept, seriesGroups } from '../../calendar/imports/importCardRules'

// The notification center's iCloud-series parts (NotificationList renders them lazily: they bring the iCloud import's
// rules and reads, which only an icloud_series_new notice needs).

/** Accept / Decline of a repeating iPhone event, under its row's text (the series sheet and Settings use the same hook).
 *  An event the app can't follow offers only Decline (its extra says so). */
export function SeriesAnswerButtons({ seriesId, canAccept, className = 'ml-[2.875rem] mr-2 pb-2', icons = true, onAnswered }: {
  seriesId: string; canAccept: boolean; className?: string
  /** The grouped list's rows: words only, so both buttons fit beside the event's name on a phone (one line a row). */
  icons?: boolean
  /** After an answer the server took: the grouped list leaves the row out at once. */
  onAnswered?: () => void
}) {
  const answer = useSeriesAnswer()
  const busy = answer.isPending ? answer.variables?.answer : undefined
  const done = { onSuccess: () => onAnswered?.() }
  return (
    <div className={cx('flex items-center gap-1.5', className)}>
      {canAccept && (
        <Button size="sm" variant="secondary" icon={icons ? <Check /> : undefined} tip="Accept · bring this repeating event into the app"
          loading={busy === 'accept'} disabled={!!busy} onClick={() => answer.mutate({ id: seriesId, answer: 'accept' }, done)}>
          Accept
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={icons ? <X /> : undefined} tip="Decline · never ask about it again"
        loading={busy === 'decline'} disabled={!!busy} onClick={() => answer.mutate({ id: seriesId, answer: 'decline' }, done)}>
        Decline
      </Button>
    </div>
  )
}

/** At most this many repeats under a grouped notice; the rest are in Settings → Calendar. */
const SERIES_SHOWN = 10

/** A calendar's waiting repeats under its grouped notice, each with Accept / Decline. Read when opened, from the
 *  Settings card's own read (`importList`: it reads the iCloud home, so never in the background); the series' ids are
 *  the server's, the buttons send only an id and an answer. */
export function CalendarSeriesList({ calendarId, onDone }: { calendarId: string; onDone?: () => void }) {
  const [open, setOpen] = useState(false)
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const q = useImportList({ enabled: open })
  const listRef = useListMotion<HTMLUListElement>()
  const waiting = seriesGroups(q.data?.series ?? []).waiting.filter(s => s.calendarId === calendarId && !answered.has(s.id))
  const shown = waiting.slice(0, SERIES_SHOWN)
  const more = waiting.length - shown.length
  return (
    <div className="ml-[2.875rem] mr-2 flex flex-col pb-2">
      <Button size="sm" variant="ghost" className="self-start" icon={open ? <ChevronUp /> : <ChevronDown />} aria-expanded={open}
        tip={open ? 'Hide the repeating events' : 'Answer here: each repeating event with its own Accept and Decline'} onClick={() => setOpen(o => !o)}>
        {open ? 'Hide' : 'Answer here'}
      </Button>
      {open && (
        q.isLoading ? <Skeleton className="mt-1 h-10 w-full rounded-row" />
          : q.isError ? (
            <p role="alert" className="flex flex-wrap items-center gap-x-2 text-meta text-fg-muted">
              {q.error instanceof Error ? q.error.message : 'The repeating events could not be read'}
              <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>Try again</Button>
            </p>
          ) : waiting.length === 0 ? <p className="px-1 py-1 text-meta text-fg-muted">None wait any more</p>
          : (
            <>
              {/* One line a repeat, the buttons in one column at the right (Decline always in the same place); the
                  names line up with the notice's title (pl-2), divided like the list around them. */}
              <ul ref={listRef} aria-label="Repeating events to answer" className="flex flex-col divide-y divide-line pl-2">
                {shown.map(s => (
                  <li key={s.id} className="flex items-center gap-2 py-1.5">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <Truncate className="text-body text-fg">{s.summary}</Truncate>
                      <Truncate className={cx('text-meta', s.unsupported ? 'text-warn' : 'text-fg-muted')}>{s.unsupported ? SERIES_UNSUPPORTED_TEXT : s.words ?? 'Repeats'}</Truncate>
                    </span>
                    <SeriesAnswerButtons seriesId={s.id} canAccept={canAccept(s)} className="shrink-0" icons={false}
                      onAnswered={() => setAnswered(a => new Set(a).add(s.id))} />
                  </li>
                ))}
              </ul>
              {more > 0 && (
                <Link to="/settings?tab=calendar" onClick={onDone} className="btn-ghost btn-sm self-start text-accent-600"
                  title="Calendar: every repeating event waiting, on the iPhone calendars card in Settings → Calendar">
                  +{more} more in Settings
                </Link>
              )}
            </>
          )
      )}
    </div>
  )
}
