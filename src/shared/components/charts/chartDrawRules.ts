// Pure rules of "a chart draws itself in once" (THEME.md §7). Import-free so
// scripts/verify-motion-effects.cjs can check them.

/** How long a chart takes to draw itself in. */
export const CHART_DRAW_MS = 450

/** When the drawn chart goes static: the draw, plus the frames recharts needs to measure and start. */
export const CHART_SETTLE_MS = CHART_DRAW_MS + 200

/** A chart below the fold is watched for coming on screen this long after it mounted: once the page has drawn. */
export const CHART_WATCH_AFTER_MS = 300

export interface ChartDrawState {
  /** The motion set runs (false under Reduce Motion). */
  motion: boolean
  /** The chart has its data. */
  ready: boolean
  /** The chart has come on screen. */
  seen: boolean
  /** Its one draw is over. */
  drawn: boolean
  /** A change of the data still eases to its new shape after the draw (the Games analytics columns). */
  morph: boolean
}

/**
 * Do the chart's series animate right now? Only with motion on, once the chart
 * has its data and has come on screen, and only for its one draw: after it —
 * a data refresh, a tooltip, a re-render — the chart is static. `morph` keeps
 * the series live after the draw, for a chart whose owner changes its range.
 */
export function chartAnimates(s: ChartDrawState): boolean {
  if (!s.motion || !s.ready || !s.seen) return false
  return !s.drawn || s.morph
}

/**
 * The app's entrance curve (fast first, gentle landing — the small charts' `barGrow` too), spelled out:
 * recharts' own name 'ease-out' is really an ease-in-out.
 */
export const CHART_DRAW_EASING = 'cubic-bezier(0.2,0.8,0.2,1)' as const

/** What every recharts series (Bar, Line, Area) takes from the shared hook. */
export function drawInProps(animates: boolean) {
  return { isAnimationActive: animates, animationBegin: 0, animationDuration: CHART_DRAW_MS, animationEasing: CHART_DRAW_EASING }
}

/** Part of the box is inside the viewport (a chart already on screen draws at once). */
export function boxInView(box: { top: number; bottom: number; left: number; right: number }, viewport: { width: number; height: number }): boolean {
  return box.bottom > 0 && box.top < viewport.height && box.right > 0 && box.left < viewport.width
}
