import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { Button, IconButton } from './Button'

/**
 * The bottom of every popup that edits or adds something, one look (owner, 26.12.2026: "same thing with different visuals
 * they should look identical"): Delete as a bin on the left, then Cancel and the one main button (`children`) on the right.
 * A popup that saves by itself (the item screen) has none.
 */
export function FormFooter({ onCancel, cancelLabel = 'Cancel', onDelete, deleteLabel = 'Delete', busy, note, small, children }: {
  onCancel?: () => void
  /** "Close" where nothing can be taken back any more, "Back" in a step. */
  cancelLabel?: string
  onDelete?: () => void
  /** Its tip and accessible name: "Delete project". */
  deleteLabel?: string
  /** A save or a delete is on its way. */
  busy?: boolean
  /** Why the main button is off, or what it will do; it takes the room between the two sides. */
  note?: ReactNode
  /** A compact sheet's footer: `sm` buttons (THEME §8). */
  small?: boolean
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-2">
      {onDelete && <IconButton label={deleteLabel} size={small ? 'sm' : 'md'} onClick={onDelete} disabled={busy} className="shrink-0 text-fg-muted hover:text-danger"><Trash2 /></IconButton>}
      <span className="min-w-0 flex-1 text-meta text-fg-muted">{note}</span>
      {onCancel && <Button variant="ghost" size={small ? 'sm' : 'md'} onClick={onCancel} disabled={busy}>{cancelLabel}</Button>}
      {children}
    </div>
  )
}
