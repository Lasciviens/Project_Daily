import { TonePill, cx } from '../../../shared/ui'
import { HoverPeek } from '../../../shared/components/HoverPeek'
import { scoreMarks, type FoodScores } from '../foodScores'

/**
 * A scanned or searched product's Nutri-Score, NOVA and Green-Score: one row
 * of up to three small marks, each a tone (a score is a status) with its
 * letter or number written. The full label ("NOVA 4 — ultra-processed") is the
 * mark's accessible name and its peek — hover with a mouse, a tap on touch.
 * Renders nothing without a real score, so a call site wires it in as it is.
 */
export function FoodScoreBadges({ scores, className }: { scores: FoodScores | null | undefined; className?: string }) {
  const marks = scoreMarks(scores)
  if (!marks.length) return null
  return (
    <div role="group" aria-label="Open Food Facts scores" className={cx('flex min-w-0 shrink-0 items-center gap-1', className)}>
      {marks.map(m => (
        <HoverPeek
          key={m.key}
          label={m.label}
          panelClassName="w-auto"
          // The tap area reaches 6px above and below the 20px pill (32px in all): inside the 8px gap both forms
          // leave around the row, so it never covers the field above or below, and never sideways into its neighbour.
          className="relative inline-flex shrink-0 rounded-full after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/50"
          trigger={(
            <TonePill tone={m.tone} className="tabular-nums">
              <span className="font-medium">{m.short}</span>
              <span className="font-bold">{m.value}</span>
            </TonePill>
          )}
        >
          <p className="font-semibold text-fg">{m.label}</p>
          <p className="text-fg-muted">From Open Food Facts</p>
        </HoverPeek>
      ))}
    </div>
  )
}
