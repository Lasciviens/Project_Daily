import { AlertTriangle, RefreshCw } from 'lucide-react'
import { CopyLater } from './CopyLater'
import { Button } from '../ui'
import { errorReport } from '../utils/errorReport'
import { errorText } from '../utils/errorText'

/**
 * A failure shown in place: what went wrong in plain words, Try again, and
 * "Copy details" — a report (where, when, build, what the server answered) to
 * paste to Claude so it can be investigated.
 */
export function ErrorNotice({ where, error, onRetry, title }: { where: string; error: unknown; onRetry?: () => void; title?: string }) {
  const message = errorText(error)
  return (
    <div role="alert" data-tone="danger" className="tone-soft flex w-full max-w-2xl flex-col gap-2 rounded-row p-3">
      <p className="flex items-start gap-2 text-body text-fg">
        <AlertTriangle aria-hidden className="tone-text mt-0.5 h-4 w-4 shrink-0" />
        <span><span className="font-semibold">{title ?? 'Something went wrong.'}</span> {message}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {onRetry && <Button size="sm" icon={<RefreshCw />} onClick={onRetry}>Try again</Button>}
        <CopyLater size="sm" variant="ghost" text={() => errorReport(where, error)} next="Details copied — paste them to Claude">Copy details</CopyLater>
      </div>
    </div>
  )
}
