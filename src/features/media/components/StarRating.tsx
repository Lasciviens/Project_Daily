import { useState } from 'react'
import { haptic } from '../../../shared/utils/haptics'
import { popIcon } from '../../../shared/ui/controlMotion'

interface Props {
  /** Stored rating 1–10 (2 points per star). 0/undefined = unrated. */
  value?: number | null
  onChange: (value: number) => void
  disabled?: boolean
}

const STARS = [1, 2, 3, 4, 5]

/**
 * 5-star rating with half-star precision → 1–10 scale.
 * Hover fills up to the cursor; click commits the selection.
 * Left half of star i = value 2i-1, right half = value 2i.
 */
export function StarRating({ value, onChange, disabled }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const fill = hover ?? value ?? 0
  // A finger leaves its hover behind: the stars go by the value once tapped, so a failed save shows the old one again.
  const pick = (n: number, half: HTMLElement) => { haptic('light'); setHover(null); popIcon(half.parentElement); onChange(n) }

  return (
    <div className="flex items-center gap-2">
      <div
        className="flex items-center"
        onMouseLeave={() => setHover(null)}
      >
        {STARS.map(i => {
          // Portion of this star that should be coloured (0, 50 or 100%).
          const portion = Math.max(0, Math.min(2, fill - (i - 1) * 2))
          const pct = (portion / 2) * 100
          return (
            // Cell is a full 44px-tall tap target (h-11) while the ★ glyph stays
            // visually small (text-2xl, centred via inset-0). Each half is a real
            // hit zone spanning the full height.
            <span key={i} className="relative inline-block w-9 h-11 leading-none">
              {/* Base (empty) star */}
              <span className="absolute inset-0 flex items-center justify-center text-2xl text-line-strong select-none">★</span>
              {/* Filled overlay clipped to pct. The star inside keeps the full
                  cell width, so a half shows the left half of the same star
                  (centring it in the narrower clip drew a second, shifted star). */}
              <span
                className="absolute inset-y-0 left-0 overflow-hidden select-none"
                style={{ width: `${pct}%` }}
              >
                <span className="absolute inset-y-0 left-0 flex w-9 items-center justify-center text-2xl text-star">★</span>
              </span>
              {/* Hover/click zones — left & right halves */}
              {!disabled && (
                <>
                  <button
                    type="button"
                    aria-label={`Rate ${i * 2 - 1}`}
                    onMouseEnter={() => setHover(i * 2 - 1)}
                    onClick={e => pick(i * 2 - 1, e.currentTarget)}
                    className="absolute inset-y-0 left-0 w-1/2 cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label={`Rate ${i * 2}`}
                    onMouseEnter={() => setHover(i * 2)}
                    onClick={e => pick(i * 2, e.currentTarget)}
                    className="absolute inset-y-0 right-0 w-1/2 cursor-pointer"
                  />
                </>
              )}
            </span>
          )
        })}
      </div>
      <span className="w-10 text-meta font-semibold text-fg-muted tabular-nums">
        {fill > 0 ? `${fill}/10` : '—'}
      </span>
    </div>
  )
}
