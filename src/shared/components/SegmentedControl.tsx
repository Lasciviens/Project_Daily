import type { ReactNode } from 'react'
import { useViewTap } from '../hooks/useViewTap'

export type SegmentedOption<T extends string> = {
  value: T
  label: ReactNode
  /**
   * The full words of a short or icon label ("Gone" → "Sold or gone"): its title, accessible name and long-press bubble on
   * touch (`app/longPressTips.ts`, owner 24.11.2026: short buttons). Start it with the label's own word.
   */
  tip?: string
  /** A choice that cannot be picked right now: shown dimmed. Say why beside the control (a disabled button shows no tip on touch). */
  disabled?: boolean
}

type SegmentedControlProps<T extends string> = {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  fullWidth?: boolean
  /** `sm`: smaller text; `xs`: a 28px pill row for a compact header (This day | All days). */
  size?: 'xs' | 'sm' | 'md'
  /**
   * Each segment as wide as its own label, with tighter sides, instead of equal shares: five views with one
   * long name ("How it works") fit a phone's width on one line (Developer → AI).
   */
  fit?: boolean
  /** What the control switches, for screen readers. */
  label?: string
  /** It switches what the page shows (never a value in a form): the tap lights its segment at once and the view follows
   *  (useViewTap). */
  view?: boolean
}

// iOS-style segmented control. Generic over a string-union value so callers get
// exhaustive typing on `value`/`onChange` without casting.
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  fullWidth = false,
  size = 'md',
  fit = false,
  label,
  view = false,
}: SegmentedControlProps<T>) {
  const tap = useViewTap(value, onChange)
  const lit = view ? tap.shown : value
  return (
    <div
      role="tablist"
      data-coming={tap.coming || undefined}
      aria-label={label}
      className={[
        'seg',
        size === 'xs' ? 'seg-xs' : '',
        fit ? 'seg-fit auto-cols-auto' : '',
        fullWidth ? 'w-full' : '',
      ].join(' ')}
    >
      {options.map(option => {
        const isActive = option.value === lit
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            title={option.tip}
            aria-label={option.tip}
            data-tip={option.tip}
            disabled={option.disabled}
            onClick={() => (view ? tap.pick : onChange)(option.value)}
            className={[
              'seg-btn flex items-center justify-center gap-1.5 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50',
              size === 'sm' ? 'text-meta' : '',
              isActive || option.disabled ? '' : 'hover:text-fg',
            ].join(' ')}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
