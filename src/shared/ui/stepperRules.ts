// What a typed number means to a Stepper. Pure (scripts/verify-stepper.cjs).

export interface StepperRange { min: number; max: number; decimals: number }

/** `off`: a number that can't be (outside min–max): it is never swapped for another one behind the owner's back. */
export type Typed = { is: 'empty' } | { is: 'number'; value: number } | { is: 'off'; value: number }

/** "72,5" and "72.5" are the same number; with no decimals it is rounded, never read as 725. */
export function readTyped(text: string, { min, max, decimals }: StepperRange): Typed {
  const clean = text.trim().replace(',', '.')
  const n = Number(clean)
  if (clean === '' || clean === '.' || !Number.isFinite(n)) return { is: 'empty' }
  const value = Number(n.toFixed(decimals))
  return value < min || value > max ? { is: 'off', value } : { is: 'number', value }
}

/** Where − and + land: always inside the range. */
export const stepTo = (n: number, { min, max, decimals }: StepperRange) => Math.min(max, Math.max(min, Number(n.toFixed(decimals))))
