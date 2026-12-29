import { RefreshCw } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Truncate, cx } from '../ui'
import { lookNow } from '../net/dbBreak'
import { errorReport } from '../utils/errorReport'
import { errorText } from '../utils/errorText'
import { CopyLater } from './CopyLater'

/**
 * Something didn't load, one look everywhere (THEME §5): one line that names it, and Try again. Never an empty answer, a
 * loading copy that stays, or red words alone. Without `onRetry` it asks again for every read that failed. With `error`
 * the reason stands under it, and "Copy" takes a report to paste to Claude (where, when, build, what the server answered).
 */
export function FailedRead({ what, title, error, where, onRetry, retrying, className }: {
  /** "your workouts": the line reads "Couldn't load your workouts." */
  what: string
  /** The whole line, where "Couldn't load …" isn't what happened. */
  title?: string
  error?: unknown
  /** The report's "Where"; default: `what`. */
  where?: string
  onRetry?: () => void
  retrying?: boolean
  className?: string
}) {
  const client = useQueryClient()
  const ask = onRetry ?? (() => { void client.refetchQueries({ predicate: q => q.state.status === 'error' }) })
  // Also while the database gets its break: a tap asks at once.
  const again = () => { lookNow(); ask() }
  return (
    <div role="alert" className={cx('flex w-full flex-wrap items-center gap-x-2 gap-y-1 py-1', className)}>
      <div className="min-w-[9rem] flex-1">
        <p className="text-body text-fg-muted">{title ?? `Couldn't load ${what}.`}</p>
        {error != null && <Truncate as="p" lines={2} className="text-meta text-fg-faint">{errorText(error)}</Truncate>}
      </div>
      {/* Together on the next line where the words need this one (a phone). */}
      <span className="ml-auto flex items-center gap-2">
        {error != null && <CopyLater size="sm" variant="ghost" text={() => errorReport(where ?? what, error)} next="Details copied — paste them to Claude">Copy</CopyLater>}
        <Button size="sm" icon={<RefreshCw />} tip={`Try again: load ${what} again`} loading={retrying} onClick={again}>Try again</Button>
      </span>
    </div>
  )
}
