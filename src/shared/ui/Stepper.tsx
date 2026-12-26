import { useState, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { IconButton } from './Button'
import { cx } from './cx'
import { readTyped, stepTo } from './stepperRules'

/**
 * A number with − and +: it can be typed, and its unit stands in the box. − and + go by `step` from the number shown
 * (`from` while the field is empty, which is then its placeholder). `null` is only sent when `from` is given. A typed number
 * that can't be turns the box red and isn't sent; leaving the field brings back the last one that can.
 */
export function Stepper({ label, value, onChange, step = 1, min = 0, max = Number.MAX_SAFE_INTEGER, unit, from, decimals = 0, disabled, small, next, emptyIs, raw, invalid, id, tight, inRow, autoFocus }: {
  label: string
  value: number | null
  onChange: (value: number | null) => void
  step?: number
  min?: number
  max?: number
  /** "kcal", "days", "×" — in the box; or a picker of the unit, which stands after it. */
  unit?: ReactNode
  /** The field may be empty: what counts then ("worked out for you"). */
  from?: number
  decimals?: number
  disabled?: boolean
  /** 36 px instead of 40 (44 on touch), for a row of its own small controls. */
  small?: boolean
  /** Where − and + go, when it is not `step` from the number (a portion, a count's halves). */
  next?: (now: number, dir: -1 | 1) => number
  /** What an emptied field means (0: no amount), where `from` doesn't apply. */
  emptyIs?: number
  /** Every typed number is sent, also one outside min–max (empty: 0): the caller holds it and says why. */
  raw?: boolean
  /** The number can't be used as it is: the box says so. */
  invalid?: boolean
  /** The field's id, for a label beside it. */
  id?: string
  /** Narrower, for a one-line row beside a name. */
  tight?: boolean
  /** In a 44 px row with its own label (the item screen): 32 px at every pointer, the unit after the +. */
  inRow?: boolean
  /** The first field of a new thing: the cursor starts here (THEME §8). */
  autoFocus?: boolean
}) {
  // What is being typed ("1," on the way to "1,5"); the number itself decides again once the field is left.
  const [typed, setTyped] = useState<string | null>(null)
  const now = value ?? from ?? min
  const word = typeof unit === 'string' ? unit : ''
  const range = { min, max, decimals }
  const reading = typed === null ? null : readTyped(typed, range)
  const wrong = invalid || reading?.is === 'off' || (reading?.is === 'empty' && from === undefined && emptyIs === undefined)
  const go = (dir: -1 | 1) => { setTyped(null); onChange(stepTo(next ? next(now, dir) : now + dir * step, range)) }
  const type = (text: string) => {
    setTyped(text)
    const got = readTyped(text, range)
    if (got.is === 'number' || (raw && got.is === 'off')) onChange(got.value)
    else if (got.is === 'empty') { if (from !== undefined) onChange(null); else if (emptyIs !== undefined || raw) onChange(emptyIs ?? 0) }
  }
  const button = (dir: -1 | 1) => (
    <IconButton bordered size={small ? 'sm' : 'md'} className={cx(inRow && '!h-8 !w-8', tight && '!w-8')} label={next ? `${dir < 0 ? 'Less' : 'More'} (${label})` : `${label} ${dir < 0 ? '−' : '+'}${step}`} disabled={disabled || (dir < 0 ? now <= min : now >= max)} onClick={() => go(dir)}>
      {dir < 0 ? <Minus aria-hidden /> : <Plus aria-hidden />}
    </IconButton>
  )
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {button(-1)}
      <span className="relative">
        <input
          id={id} type="text" inputMode={decimals ? 'decimal' : 'numeric'} autoComplete="off" disabled={disabled} autoFocus={autoFocus} data-autofocus={autoFocus || undefined}
          aria-invalid={wrong || undefined} title={reading?.is === 'off' ? `${min} to ${max}` : undefined}
          aria-label={from !== undefined ? `${label} (empty: ${from}${word ? ` ${word}` : ''}, worked out)` : label}
          value={typed ?? (value === null ? '' : String(value))} placeholder={from !== undefined ? String(from) : undefined}
          onChange={e => type(e.target.value.replace(/[^\d.,]/g, ''))}
          onBlur={() => setTyped(null)}
          className={cx('input text-center tabular-nums', (small || inRow) && 'input-sm', inRow ? 'w-[3em] px-1' : !word ? 'w-16' : tight ? 'w-[4.5rem] !pl-1.5 pr-6' : small ? 'w-20 pr-9' : 'w-[6.5rem] pr-11', wrong && 'border-danger')}
        />
        {word && !inRow && <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-meta text-fg-muted">{word}</span>}
      </span>
      {typeof unit !== 'string' && unit}
      {button(1)}
      {unit && inRow && <span aria-hidden className="ml-0.5 text-body text-fg-2">{unit}</span>}
    </span>
  )
}
