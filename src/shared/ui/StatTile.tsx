import { useState, type ReactNode } from 'react'
import { cx } from './cx'
import type { Tone } from './Tone'
import { Truncate } from './Truncate'
import { AnimatedNumber } from './AnimatedNumber'

interface StatTileProps {
  label: ReactNode
  /** A whole number counts up when the tile appears and eases to a new value (`AnimatedNumber`); anything else is shown as given. */
  value: ReactNode
  /**
   * False while a counted `value` is not the real one yet (a read it depends on is still loading): the tile keeps
   * its last number, or the number's room on a first load — it never shows or counts to a placeholder.
   */
  ready?: boolean
  /** Unit or qualifier after the number ("kcal", "/ 8"). */
  unit?: ReactNode
  hint?: ReactNode
  /** The hint wraps instead of being cut: where it says what the number is made of. */
  wrapHint?: boolean
  /** The change against something (the weekly report's "↗ +55 %"), on the number's line after its unit. */
  change?: ReactNode
  /** A recessed, compact tile inside a card (surface-2, no border or shadow, a smaller number): never a card in a card. */
  inset?: boolean
  icon?: ReactNode
  tone?: Tone
  onClick?: () => void
  className?: string
}

/**
 * A tile's counted number. Until its first real value it only keeps the room (a placeholder would be a wrong
 * number, and a count-up to it a wrong animation); from then on `AnimatedNumber` holds the last number while a
 * new one loads.
 */
function CountedFigure({ value, ready }: { value: number; ready: boolean }) {
  const [real, setReal] = useState(ready)
  if (ready && !real) setReal(true)
  return real ? <AnimatedNumber value={value} ready={ready} /> : <span className="invisible">{value}</span>
}

/** A KPI: eyebrow label, big tabular number, one line of context. */
export function StatTile({ label, value, unit, hint, wrapHint = false, change, inset = false, icon, tone, onClick, className, ready = true }: StatTileProps) {
  const figure = typeof value === 'number' && Number.isInteger(value) ? <CountedFigure value={value} ready={ready} /> : value
  const body = (
    <>
      <span className="flex items-center gap-1.5 section-label">
        {icon != null && <span aria-hidden className="[&_svg]:h-3.5 [&_svg]:w-3.5">{icon}</span>}
        {label}
      </span>
      <span className={cx('flex flex-wrap items-baseline gap-x-1', inset ? 'mt-0.5' : 'mt-1.5')}>
        <span data-tone={tone} className={cx(inset ? 'text-title' : 'text-kpi', 'font-bold tabular-nums tracking-tight', tone ? 'tone-text' : 'text-fg')}>{figure}</span>
        {unit != null && <span className="text-meta font-medium text-fg-muted">{unit}</span>}
        {change != null && <span className="ml-0.5 min-w-0">{change}</span>}
      </span>
      {hint != null && (wrapHint
        ? <span className="mt-0.5 text-meta text-fg-muted">{hint}</span>
        : <Truncate className="mt-0.5 text-meta text-fg-muted">{hint}</Truncate>)}
    </>
  )
  const base = cx('flex min-w-0 flex-col', inset ? 'p-3' : 'p-4', className)
  return onClick
    ? <button type="button" onClick={onClick} className={cx(inset ? 'press-feedback rounded-row bg-surface-2 text-left' : 'card-interactive text-left', base)}>{body}</button>
    : <div className={cx(inset ? 'rounded-row bg-surface-2' : 'card', base)}>{body}</div>
}
