import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { IconButton } from './Button'
import { cx } from './cx'

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const read = (text: string) => { const n = Number(text.replace(',', '.')); return text.trim() === '' || !Number.isFinite(n) ? null : n }

/**
 * A number with − and +: it can be typed, and its unit stands in the box. − and + go by `step` from the number shown
 * (`from` while the field is empty, which is then its placeholder). `null` is only sent when `from` is given.
 */
export function Stepper({ label, value, onChange, step = 1, min = 0, max = Number.MAX_SAFE_INTEGER, unit, from, decimals = 0, disabled, small }: {
  label: string
  value: number | null
  onChange: (value: number | null) => void
  step?: number
  min?: number
  max?: number
  /** "kcal", "days", "×". */
  unit?: string
  /** The field may be empty: what counts then ("worked out for you"). */
  from?: number
  decimals?: number
  disabled?: boolean
  /** 36 px instead of 40 (44 on touch), for a row of its own small controls. */
  small?: boolean
}) {
  // What is being typed ("1," on the way to "1,5"); the number itself decides again once the field is left.
  const [typed, setTyped] = useState<string | null>(null)
  const now = value ?? from ?? min
  const round = (n: number) => Number(n.toFixed(decimals))
  const go = (dir: -1 | 1) => { setTyped(null); onChange(clamp(round(now + dir * step), min, max)) }
  const type = (text: string) => {
    setTyped(text)
    const n = read(text)
    if (n !== null) onChange(clamp(round(n), min, max))
    else if (text.trim() === '' && from !== undefined) onChange(null)
  }
  const button = (dir: -1 | 1) => (
    <IconButton bordered size={small ? 'sm' : 'md'} label={`${label} ${dir < 0 ? '−' : '+'}${step}`} disabled={disabled || (dir < 0 ? now <= min : now >= max)} onClick={() => go(dir)}>
      {dir < 0 ? <Minus aria-hidden /> : <Plus aria-hidden />}
    </IconButton>
  )
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {button(-1)}
      <span className="relative">
        <input
          type="text" inputMode={decimals ? 'decimal' : 'numeric'} autoComplete="off" disabled={disabled}
          aria-label={from !== undefined ? `${label} (empty: ${from}${unit ? ` ${unit}` : ''}, worked out)` : label}
          value={typed ?? (value === null ? '' : String(value).replace('.', ','))} placeholder={from !== undefined ? String(from) : undefined}
          onChange={e => type(e.target.value.replace(decimals ? /[^\d.,]/g : /\D/g, ''))}
          onBlur={() => setTyped(null)}
          className={cx('input text-center tabular-nums', small && 'input-sm', unit ? (unit.length > 3 ? 'w-[6.5rem] pr-11' : 'w-24 pr-9') : 'w-16')}
        />
        {unit && <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-meta text-fg-muted">{unit}</span>}
      </span>
      {button(1)}
    </span>
  )
}
