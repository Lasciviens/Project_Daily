import { useState, type InputHTMLAttributes } from 'react'
import { parsePrice } from '../priceRead'

const shown = (v: number | null) => (v == null ? '' : String(v))

/**
 * An amount of money, typed or pasted as shops write it: "1.299,50", "1 299,50", "1,299.50" and "12.990" are thousands
 * (`parsePrice`, the one reading of a price; Settings → Subscriptions uses it too). What is typed stays as typed; once the
 * field is left it shows the number it was read as. Food's DecimalInput had read "1.299,50" as 1.2995 (29.12.2026). An
 * exchange rate is no amount: it keeps DecimalInput, where a point is always a decimal point.
 */
export function MoneyInput({ value, onValue, onBlur, ...rest }: {
  value: number | null
  onValue: (v: number | null) => void
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(() => shown(value))
  const [seen, setSeen] = useState(value)
  // Only what was typed here is written anew on leaving: a stored 12.345 merely looked at stays as it is.
  const [typed, setTyped] = useState(false)
  if (value !== seen) {
    setSeen(value)
    if (parsePrice(text) !== value) setText(shown(value))
  }
  return (
    <input {...rest} inputMode="decimal" value={text}
      onChange={e => { const t = e.target.value.replace(/[^\d.,\s]/g, ''); setText(t); setTyped(true); onValue(parsePrice(t)) }}
      onBlur={e => { if (typed) { setText(shown(parsePrice(text))); setTyped(false) } onBlur?.(e) }} />
  )
}
