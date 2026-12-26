import { Trash2, X } from 'lucide-react'
import { IconButton } from './Button'
import { cx } from './cx'

// Taking a row away, one meaning for each icon: a bin deletes the thing itself; an × only takes it off this list and it
// lives on elsewhere. A row with two or more actions has neither: both stand in its ⋯ (RowMenu).

interface Props { /** "Delete Oat milk", "Remove from the queue". */ label: string; onClick: () => void; disabled?: boolean; className?: string }

export const DeleteButton = ({ label, onClick, disabled, className }: Props) => (
  <IconButton label={label} onClick={onClick} disabled={disabled} className={cx('text-fg-faint hover:text-danger', className)}><Trash2 aria-hidden /></IconButton>
)

export const TakeOffButton = ({ label, onClick, disabled, className }: Props) => (
  <IconButton label={label} onClick={onClick} disabled={disabled} className={cx('text-fg-faint', className)}><X aria-hidden /></IconButton>
)
