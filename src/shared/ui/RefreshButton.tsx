import { RefreshCw } from 'lucide-react'
import { IconButton } from './Button'
import { cx } from './cx'

/** Asks for the newest: an icon that turns while it is asking. `what`: "the weather" → "Refresh the weather". */
export function RefreshButton({ what, onClick, busy, className }: { what: string; onClick: () => void; busy?: boolean; className?: string }) {
  return (
    <IconButton label={`Refresh ${what}`} onClick={onClick} disabled={busy} className={cx('shrink-0', className)}>
      <RefreshCw aria-hidden className={cx(busy && 'animate-spin motion-reduce:animate-none')} />
    </IconButton>
  )
}
