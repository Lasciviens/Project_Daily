import { Suspense } from 'react'
import { ToneDot, cx } from '../../../shared/ui'
import { formatDateTime } from '../../../shared/utils/dateFormat'
import { useConnectionWatch, useWatchFollows } from '../hooks/useConnectionWatch'
import { lastWorked, lineWords, type Watched } from '../connectionWatch'
import { lazyPart } from '../../../shared/utils/lazyPage'

/** Only while Google is stuck, so not in Settings' first download. */
const WaitingForGoogle = lazyPart('waiting-for-google', () => import('../../todo/components/WaitingForGoogle').then(m => m.WaitingForGoogle))

/**
 * "Last worked 24.12.2026 14:30" — the one line every watched card on Settings → Subscriptions says it with, and that
 * the connection has stopped when the database says so (248's connection_watch, which the daily check reads too); a sync of
 * which only a part may fail says "Not fully synced since …", and Google's then names the change that waits (Trakt's card has
 * that in its facts). `known`: the time the card reads for itself (lastWorked). Nothing for a connection that is not watched.
 */
export function LastWorked({ connection, known }: { connection: Watched; known?: string | null }) {
  const watch = useConnectionWatch()
  useWatchFollows(known)
  const row = watch.data?.find(w => w.connection === connection)
  const line = lastWorked(row, known)
  // Its room is kept while the answer is on its way: the card doesn't grow when it lands.
  if (!line) return watch.isPending ? <p aria-hidden className="mt-1 text-meta">&nbsp;</p> : null
  const text = (
    <p className={cx('mt-1 flex items-center gap-1.5 text-meta tabular-nums', line.stopped ? 'font-semibold text-warn' : 'text-fg-2')}
      title={row ? `The app tells you when it has been silent for ${row.silentDays === 1 ? 'a day' : `${row.silentDays} days`}` : undefined}>
      <ToneDot tone={line.stopped ? 'warn' : line.at ? 'success' : 'neutral'} className="shrink-0" />
      {!line.at ? 'Has not worked yet' : `${lineWords(connection, line.stopped)} ${formatDateTime(line.at)}`}
    </p>
  )
  return connection === 'google' && line.stopped ? <>{text}<Suspense fallback={null}><WaitingForGoogle /></Suspense></> : text
}

/** The watch's own state, at the top of the page: shown only when it can't be trusted — the daily check has not run for
 *  two days (the database's timers may have stopped), or the times could not be read. */
export function WatchNote() {
  const watch = useConnectionWatch()
  const check = watch.data?.find(w => w.connection === 'daily_check')
  const text = watch.isError ? 'When each connection last worked could not be read.'
    : check?.stopped && check.lastWorkedAt ? `The daily check last ran ${formatDateTime(check.lastWorkedAt)}: no notice comes when a connection stops.`
      : null
  if (!text) return null
  return <p role="status" data-tone="warn" className="tone-soft w-fit rounded-control px-3 py-2 text-meta text-fg">{text}</p>
}
