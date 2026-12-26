import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cx } from './cx'
import { HapticInput } from './HapticInput'
import type { Tone } from './Tone'

/**
 * The one tick (THEME §7 "A tick you can see"): something the owner does and marks done — a task, a repeat's day, a
 * training session, a dose, a thing to buy, a goal. It fills and its check draws itself the moment it is tapped, and an
 * iPhone gives its small tap in the hand (HapticInput). Not for a choice in a form (`Checkbox`).
 *
 * `justDone`: ticked here just now (useTickHold's `justTicked`) — only then it pops; a list opened with done rows is still.
 * `saving`: shown at once, not stored yet — a shade lighter until it is.
 */
export function Tick({ checked, onToggle, label, title, disabled, shape = 'round', mark, justDone, saving, className, children }: {
  checked: boolean
  onToggle: () => void
  /** What a tap does ("Mark as done", "Mark as open"). */
  label: string
  title?: string
  disabled?: boolean
  /** `box`: a thing on a list to buy or pack. */
  shape?: 'round' | 'box'
  /** The empty ring in a tone (a task's priority on a phone's row, instead of a dot beside the title). A colour never says
   *  it alone: `word` ("High priority") is part of the tick's name and its tip. */
  mark?: { tone: Tone; word: string }
  justDone?: boolean
  saving?: boolean
  /** The tap area's size and place (44px on touch unless the row says otherwise). */
  className?: string
  /** Shown in place of the empty ring's middle (a number, a phase's mark). */
  children?: ReactNode
}) {
  return (
    <span className={cx('group/tick relative flex shrink-0 items-center justify-center', className ?? 'h-11 w-11')} title={title ?? mark?.word}
      onClick={e => e.stopPropagation()}>
      <span aria-hidden data-tone={checked ? undefined : mark?.tone} className={cx(
        'flex h-5 w-5 items-center justify-center border-2 transition-colors duration-150',
        shape === 'round' ? 'rounded-full' : 'rounded-[6px]',
        checked ? 'border-accent-500 bg-accent-500 text-on-accent' : mark ? 'tone-ring' : 'border-line-strong group-hover/tick:border-accent-500',
        checked && justDone && 'motion-check-pop',
        saving && 'is-saving',
      )}>
        {checked ? <Check className="h-3 w-3" strokeWidth={3} /> : children}
      </span>
      <HapticInput checked={checked} onChange={onToggle} label={mark ? `${label}, ${mark.word}` : label} disabled={disabled} role="checkbox" />
    </span>
  )
}

/** A done row's words: struck through, and for a tick made here just now a line crosses them (over every line of a
 *  wrapped title: it is inline). */
export function Struck({ done, now, children }: { done: boolean; now?: boolean; children: ReactNode }) {
  return <span className={cx(done && 'line-through', done && now && 'motion-strike-in')}>{children}</span>
}
