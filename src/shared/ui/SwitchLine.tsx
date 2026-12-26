import { useId, type ReactNode } from 'react'
import { cx } from './cx'
import { Switch } from './Switch'

/**
 * One yes/no with its words, as on the iPhone: the words, then the switch (THEME §5). The whole line switches it. On a line
 * of its own the switch stands at the right edge; in a row of controls it follows its words. `dense`: the small one, for a
 * row of small text. Ticking things in a list is no yes/no: that is a checkbox (the round tick).
 */
export function SwitchLine({ on, onChange, label, children, dense = false, disabled, tip, className }: {
  on: boolean
  onChange: (on: boolean) => void
  /** What it switches: its name for screen readers, and the words unless `children` gives them. Without it the words name it. */
  label?: string
  children?: ReactNode
  dense?: boolean
  disabled?: boolean
  /** The full description, starting with the label's own word. */
  tip?: string
  className?: string
}) {
  // Tied by id: a help bubble in the words is a button too, and a label reaches for the first control in it.
  const id = useId()
  return (
    <label htmlFor={id} title={tip} className={cx('flex cursor-pointer select-none items-center justify-between text-fg-2', dense ? 'min-h-[36px] gap-2 text-meta' : 'min-h-[44px] gap-3 text-body', className)}>
      <span className="min-w-0">{children ?? label}</span>
      <Switch id={id} size={dense ? 'xs' : 'sm'} on={on} onChange={onChange} label={label} disabled={disabled} />
    </label>
  )
}
