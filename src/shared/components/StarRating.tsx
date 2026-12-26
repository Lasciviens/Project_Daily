import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { cx } from '../ui'
import { popIcon } from '../ui/controlMotion'
import { haptic } from '../utils/haptics'

const STAR = 'M12 2.6l2.9 5.88 6.5.95-4.7 4.58 1.1 6.47L12 17.43l-5.8 3.05 1.1-6.47-4.7-4.58 6.5-.95z'
const PLACES = [1, 2, 3, 4, 5]

/** One star, `fill` of it (0–1) in the star's colour over the empty one. */
export function StarIcon({ size = 14, fill = 1 }: { size?: number; fill?: number }) {
  return (
    <span aria-hidden className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size} height={size} className="absolute inset-0 text-line-strong"><path d={STAR} fill="currentColor" /></svg>
      {fill > 0 && (
        <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${Math.min(1, fill) * 100}%` }}>
          <svg viewBox="0 0 24 24" width={size} height={size} className="max-w-none text-star"><path d={STAR} fill="currentColor" /></svg>
        </span>
      )}
    </span>
  )
}

const words = (value: number | null) => (value === null ? 'Not rated' : `${value} of 10`)
const fillOf = (value: number, place: number) => Math.max(0, Math.min(1, value / 2 - (place - 1)))
/** The left half of a star is one point less than its right half. */
const valueAt = (e: MouseEvent<HTMLElement>, place: number) => {
  const r = e.currentTarget.getBoundingClientRect()
  return place * 2 - (e.clientX < r.left + r.width / 2 ? 1 : 0)
}

/**
 * Your rating of a film, a game or a book: five stars in halves, stored and shown out of 10 ("8/10"). The mouse previews,
 * a tap sets it, a second tap on the same value clears it (`onClear`), ← and → step by one. Without `onChange` it only shows.
 */
export function StarRating({ value, onChange, onClear, disabled, size = 24, number = true, className }: {
  /** 1–10; null, 0 or absent: not rated. */
  value?: number | null
  onChange?: (value: number) => void
  /** Absent: a rating can be changed, not taken away. */
  onClear?: () => void
  disabled?: boolean
  size?: number
  /** The number after the stars. */
  number?: boolean
  className?: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const saved = value || null
  const shown = hover ?? saved
  const said = number && <span className="min-w-[2.6rem] text-meta font-semibold tabular-nums text-fg-muted">{shown ? `${shown}/10` : '—'}</span>

  if (!onChange) {
    return (
      <span role="img" aria-label={words(saved)} className={cx('inline-flex items-center gap-2', className)}>
        <span className="inline-flex items-center gap-[2px]">{PLACES.map(n => <StarIcon key={n} size={size} fill={fillOf(saved ?? 0, n)} />)}</span>
        {said}
      </span>
    )
  }
  const set = (next: number | null) => {
    if (disabled || next === saved) return
    if (next === null) onClear?.()
    else onChange(next)
  }
  // A finger leaves its hover behind: the stars go by the value once tapped, so a failed save shows the old one again.
  const pick = (next: number, star: HTMLElement) => { if (disabled) return; haptic('light'); setHover(null); popIcon(star); set(next === saved && onClear ? null : next) }
  const onKeyDown = (e: KeyboardEvent) => {
    const now = saved ?? 0
    const next = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? Math.min(10, now + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? (now > 1 ? now - 1 : null)
      : e.key === 'Home' ? 1 : e.key === 'End' ? 10
      : e.key === 'Delete' || e.key === 'Backspace' ? null
      : undefined
    if (next === undefined) return
    e.preventDefault()
    set(next)
  }
  return (
    <span className={cx('inline-flex items-center gap-2', className)}>
      <span
        role="slider" tabIndex={0} aria-label="Your rating" aria-disabled={disabled || undefined} aria-valuemin={0} aria-valuemax={10} aria-valuenow={saved ?? 0} aria-valuetext={words(saved)}
        onKeyDown={onKeyDown} onPointerLeave={() => setHover(null)}
        className={cx('inline-flex min-h-11 items-center rounded-control', !disabled && 'cursor-pointer')}
      >
        {PLACES.map(n => (
          <span key={n} className="flex min-w-9 items-center justify-center self-stretch"
            onPointerMove={e => { if (!disabled && e.pointerType === 'mouse') setHover(valueAt(e, n)) }} onClick={e => pick(valueAt(e, n), e.currentTarget)}>
            <StarIcon size={size} fill={fillOf(shown ?? 0, n)} />
          </span>
        ))}
      </span>
      {said}
    </span>
  )
}
