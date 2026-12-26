// How a number is written, one way in the whole app (THEME §11): a space between thousands and a point before decimals —
// "1 035 kcal", "14 990 NOK", "72.5 kg" — and a percent sign right after its number: "46%". The space never breaks a line.
// A length of time is formatDurationMinutes' ("1h 30m"), a date dateFormat's.

const NBSP = '\u00a0'

/** `decimals`: exactly so many; `{ max }`: at most so many. Without it: as many as the number has, three at most. */
export function num(n: number, decimals?: number | { max: number }): string {
  const digits = decimals === undefined ? undefined
    : typeof decimals === 'number' ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
    : { maximumFractionDigits: decimals.max }
  return n.toLocaleString('en-GB', digits).replace(/,/g, NBSP).replace(/^-/, '−')
}

/** "46%". */
export const pct = (n: number, decimals?: number | { max: number }): string => `${num(n, decimals)}%`

/** A number, already written, with its unit: "72.5 kg", "18.1%". */
export const withUnit = (text: string | number, unit: string): string => (unit === '%' ? `${text}%` : `${text}${NBSP}${unit}`)
