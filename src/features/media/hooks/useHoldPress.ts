import { useEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from 'react'
import { haptic } from '../../../shared/utils/haptics'

/** Longer than a tap, shorter than the tip a long press shows elsewhere (app/longPressTips.ts leaves `data-hold` alone). */
const HOLD_MS = 450
const MOVED = 10

/**
 * Press and hold on one of a list's things, on touch: `onHold` gets the element marked `data-hold`. The tap that ends the
 * press is not one, and a finger that moves is scrolling.
 */
export function useHoldPress(onHold: (el: HTMLElement) => void) {
  const act = useRef(onHold)
  useEffect(() => { act.current = onHold })
  const state = useRef<{ timer: number; x: number; y: number; held: boolean }>({ timer: 0, x: 0, y: 0, held: false })
  useEffect(() => { const s = state.current; return () => window.clearTimeout(s.timer) }, [])
  return useMemo(() => {
    const stop = () => { window.clearTimeout(state.current.timer); state.current.timer = 0 }
    return {
      onPointerDown: (e: PointerEvent) => {
        stop()
        const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hold]') : null
        state.current = { timer: 0, x: e.clientX, y: e.clientY, held: false }
        if (!el || e.pointerType === 'mouse' || !e.isPrimary) return
        state.current.timer = window.setTimeout(() => { state.current.timer = 0; state.current.held = true; haptic('medium'); act.current(el) }, HOLD_MS)
      },
      onPointerMove: (e: PointerEvent) => { if (state.current.timer && Math.hypot(e.clientX - state.current.x, e.clientY - state.current.y) > MOVED) stop() },
      onPointerUp: stop, onPointerCancel: stop,
      onClickCapture: (e: MouseEvent) => { if (state.current.held) { state.current.held = false; e.preventDefault(); e.stopPropagation() } },
      // The browser's own press menu would come on top of it.
      onContextMenu: (e: MouseEvent) => { if (state.current.timer || state.current.held) e.preventDefault() },
    }
  }, [])
}
