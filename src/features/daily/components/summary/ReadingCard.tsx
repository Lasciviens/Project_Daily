import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, Flame, Timer } from 'lucide-react'
import { Cell, FIGURES_2, Fig, StatBox, StatNote, StatValue } from './cellKit'
import { HeadingLink } from '../../../../shared/components/HeadingLink'
import { Truncate, cx } from '../../../../shared/ui'
import { LOOK } from '../../../../shared/look'
import { useEntityModal } from '../../../../shared/modals'
import { useKoboFeedState } from '../../../books/hooks/useBooks'
import { RECENT_READING_DAYS, useLibrary, useReadingEvents, useReadingSettings, useReadingStreak } from '../../../books/hooks/useLibrary'
import { currentlyReading, localDay, secondsByDay, sortForLibrary } from '../../../books/readingAggregate'
import { BookCover } from '../../../books/components/BookCover'
import { formatDateTime, formatWeekdayDate } from '../../../../shared/utils/dateFormat'
import { formatDurationMinutes } from '../../../../shared/utils/formatDuration'

// Reading on the glance board, in the board's boxes: minutes on the viewed day
// against the goal, the streak, and the book in hand with the last time it was
// read (owner, 26.10.2026: "show the last time read") — Home's Books tile's
// rule (currentlyReading: page events or the Kobo's own last open), up to the
// viewed day. A day the Kobo has not reported reads "Not synced yet"
// (docs/kobo/REFERENCE.md §5).
export function ReadingCard({ date }: { date: string }) {
  const events = useReadingEvents(RECENT_READING_DAYS)
  const { data: settings } = useReadingSettings()
  const { data: sync } = useKoboFeedState()
  const { data: books = [] } = useLibrary()
  const modal = useEntityModal()
  const goal = settings?.daily_minutes_goal ?? 20
  const perDay = secondsByDay(events.data ?? [])
  const minutes = Math.floor((perDay.get(date) ?? 0) / 60)
  const today = localDay(new Date())
  const lastSeenDay = sync?.last_seen_at ? localDay(new Date(sync.last_seen_at)) : null
  const streak = useReadingStreak(120, lastSeenDay, settings?.streak_min_minutes ?? 1)
  const current = sortForLibrary(books.filter(b => b.kind !== 'news' && b.read_status === 'reading'), 'recent')[0]
  const unknown = minutes === 0 && date !== today && (!lastSeenDay || date >= lastSeenDay)
  const lastRead = useMemo(() => {
    if (!current) return null
    const upTo = (events.data ?? []).filter(e => localDay(new Date(e.started_at)) <= date)
    const at = currentlyReading(books, upTo, date).find(c => c.bookId === current.id)?.lastAt ?? null
    if (at == null || localDay(new Date(at)) <= date) return at
    // The Kobo's own last open is after the viewed day: that day's last page event instead.
    const own = upTo.filter(e => e.book_id === current.id).map(e => Date.parse(e.started_at))
    return own.length ? Math.max(...own) : null
  }, [books, events.data, current, date])

  return (
    <Cell icon={<BookOpen />} title="Reading" action={<HeadingLink to="/books?tab=stats">Books</HeadingLink>}
      figures={events.isLoading ? undefined : books.length === 0 && !events.data?.length ? 'No books yet' : <>
        {unknown ? 'Not synced yet' : <><Fig>{formatDurationMinutes(minutes)}</Fig> of {formatDurationMinutes(goal)}</>} · <Fig>{streak.current}</Fig> {streak.current === 1 ? 'day' : 'days'} in a row
      </>}>
      {books.length === 0 && !events.data?.length ? (
        <Link to="/books" className="flex min-h-[44px] items-center text-body text-fg-muted hover:text-accent-600">
          No books synced yet — set up the Kobo
        </Link>
      ) : (
        <>
          <div className={LOOK === 'a' ? FIGURES_2 : 'grid grid-cols-2 gap-2'}>
            <StatBox icon={<Timer aria-hidden />} label={date === today ? 'Today' : formatWeekdayDate(date)}>
              <StatValue tone={!unknown && goal > 0 && minutes >= goal ? 'success' : undefined}>{unknown ? '?' : formatDurationMinutes(minutes)}</StatValue>
              <StatNote>{unknown ? 'Not synced yet' : `of ${formatDurationMinutes(goal)}`}</StatNote>
            </StatBox>
            <StatBox icon={<Flame aria-hidden />} label="Streak">
              <StatValue tone={streak.current > 0 ? 'star' : undefined}>{streak.current}</StatValue>
              <StatNote tone={streak.atRisk ? 'warn' : undefined}>{streak.atRisk ? 'read today to keep it' : streak.current === 1 ? 'day in a row' : 'days in a row'}</StatNote>
            </StatBox>
          </div>
          {current && (
            <button type="button" onClick={() => modal.open({ kind: 'book', id: current.id })}
              className={cx('row row-interactive -mx-2 w-[calc(100%+1rem)] gap-2.5 px-2 text-left', LOOK === 'a' ? '!min-h-0 py-0.5' : 'py-1')}>
              <BookCover book={current} size="sm" className={cx('shrink-0', LOOK === 'a' ? 'w-6' : 'w-8')} />
              <span className="min-w-0 flex-1">
                <Truncate as="span" className="block text-body font-semibold text-fg">{current.title}</Truncate>
                <span className="block text-meta tabular-nums text-fg-muted">
                  {Math.round(current.progress_pct ?? 0)}%{lastRead != null ? ` · last read ${formatDateTime(new Date(lastRead))}` : ''}
                </span>
              </span>
            </button>
          )}
        </>
      )}
    </Cell>
  )
}
