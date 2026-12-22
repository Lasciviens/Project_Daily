import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useMotion } from '../../hooks/useMotion'
import { CHART_SETTLE_MS, CHART_WATCH_AFTER_MS as WATCH_AFTER_MS, boxInView, chartAnimates, drawInProps } from './chartDrawRules'

interface Options {
  /** False while the chart has no data yet: the draw waits for it. */
  ready?: boolean
  /** A change of the data still eases to its new shape after the draw (the Games analytics columns, on a new range). */
  morph?: boolean
}

/**
 * A chart draws itself in once, when it first comes on screen (THEME.md §7) —
 * the one place that decides it, for every recharts chart:
 *
 *   const { key: drawKey, attach: drawRef, series: draw } = useChartDrawIn()
 *   <div key={drawKey} ref={drawRef} style={{ height: 140 }}>
 *     <ResponsiveContainer>…<Bar {...draw} /><Line {...draw} />
 *
 * Before the chart is seen and after its one draw the series are static
 * (`isAnimationActive: false`), so a data refresh, a tooltip or a re-render
 * never animates; under Reduce Motion it never draws at all. A chart below
 * the fold is there, drawn, from the start; `key` mounts its box afresh the
 * moment it comes on screen, which is what makes recharts draw it from empty
 * (switching the flag on a mounted Bar replays nothing). A chart on screen
 * from the start keeps its box: it has drawn nothing yet.
 */
export function useChartDrawIn<E extends HTMLElement = HTMLDivElement>({ ready = true, morph = false }: Options = {}) {
  const motion = useMotion()
  const id = useId()
  const [seen, setSeen] = useState(false)
  // Seen only after it was already on the page, drawn: its box mounts afresh for the draw.
  const [late, setLate] = useState(false)
  const [drawn, setDrawn] = useState(false)
  const animates = chartAnimates({ motion, ready, seen, drawn, morph })
  const drawing = animates && !drawn

  // On screen already? Decided as the box mounts, before the first paint, so a
  // chart in view starts empty and draws — it never flashes drawn first. One
  // below the fold waits for the scroll that brings it in.
  const attach = useCallback((el: E | null) => {
    if (!el || !motion) return
    if (typeof IntersectionObserver === 'undefined' || boxInView(el.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight })) {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      io.disconnect()
      setSeen(true)
      setLate(true)
    })
    // Watched a moment later, not in this commit: the chart is below the fold,
    // so nothing is lost, and the frames that draw the page now are left alone
    // (an observer registered right here changed how Chromium grouped them on
    // Developer → AI: scripts/audit-cls.mjs then more often read the tab's own
    // two loading steps as one bigger layout shift).
    const start = window.setTimeout(() => io.observe(el), WATCH_AFTER_MS)
    return () => {
      window.clearTimeout(start)
      io.disconnect()
    }
  }, [motion])

  useEffect(() => {
    if (!drawing) return
    const t = window.setTimeout(() => setDrawn(true), CHART_SETTLE_MS)
    return () => window.clearTimeout(t)
  }, [drawing])

  const series = useMemo(() => drawInProps(animates), [animates])
  return { key: late ? `${id}seen` : id, attach, series }
}
