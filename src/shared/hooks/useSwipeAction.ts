import { useCallback, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { useMotion } from './useMotion'

const MAX_THRESHOLD_PX = 96
const SHARE_OF_WIDTH = 0.35
const LEAVE_MS = 180

/**
 * Swipe a row left to act on it at once (the notification center's archive, iOS Mail's swipe): touch and pen only — a
 * mouse uses the row's own button, which every swipe action must also have (the touch-less and keyboard way). Past the
 * threshold (35 % of the row, at most 96 px) the action is `armed`; letting go there runs it — the row first slides out
 * when the device allows motion (`useMotion`), at once when Reduce Motion is on. Short of it the row springs back.
 * Pointer capture starts only once the move is clearly sideways (useSwipeToReveal's lesson: capturing on pointerdown
 * turned every tap on a child button into a tap on the row), and the click that ends a swipe is swallowed.
 * A cancelled touch (the browser took the gesture over: a scroll, a system swipe, a call) springs back and never acts —
 * only letting go does (09.12.2026: a cancel used to count as letting go, so a row could archive by itself).
 * `reset` brings a row back when its action failed.
 */
export function useSwipeAction(onCommit: () => void, enabled = true) {
  const motion = useMotion()
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [gone, setGone] = useState(false)
  // Worked out while the finger moves (refs are never read during render: react-hooks/refs).
  const [armed, setArmed] = useState(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const axis = useRef<'x' | 'y' | null>(null)
  const width = useRef(0)
  const last = useRef(0)
  const swallow = useRef(false)

  const threshold = () => Math.min(MAX_THRESHOLD_PX, Math.max(48, width.current * SHARE_OF_WIDTH))

  const onPointerDown = useCallback((e: PointerEvent<HTMLElement>) => {
    // A new touch starts fresh: a cancelled swipe's click (never delivered) must not swallow this one's (C10).
    swallow.current = false
    if (!enabled || gone || e.pointerType === 'mouse') return
    start.current = { x: e.clientX, y: e.clientY }
    axis.current = null
    width.current = e.currentTarget.getBoundingClientRect().width
  }, [enabled, gone])

  const onPointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    if (!start.current) return
    const mx = e.clientX - start.current.x
    const my = e.clientY - start.current.y
    if (!axis.current) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
      axis.current = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'
      if (axis.current === 'x') {
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the pointer already ended: nothing to keep */ }
        setDragging(true)
      }
    }
    if (axis.current !== 'x') return
    last.current = Math.min(0, mx)
    setDx(last.current)
    setArmed(-last.current >= threshold())
  }, [])

  const end = useCallback(() => {
    if (!start.current) return
    start.current = null
    setDragging(false)
    setArmed(false)
    if (axis.current !== 'x') { axis.current = null; return }
    axis.current = null
    swallow.current = true
    if (-last.current >= threshold()) {
      setGone(true)
      if (motion) {
        setDx(-width.current)
        window.setTimeout(onCommit, LEAVE_MS)
      } else onCommit()
    } else setDx(0)
    last.current = 0
  }, [motion, onCommit])

  // No click follows a cancelled pointer, so nothing is swallowed either.
  const cancel = useCallback(() => {
    if (!start.current) return
    start.current = null
    axis.current = null
    last.current = 0
    setDragging(false)
    setArmed(false)
    setDx(0)
  }, [])

  const onClickCapture = useCallback((e: MouseEvent) => {
    if (!swallow.current) return
    swallow.current = false
    e.preventDefault()
    e.stopPropagation()
  }, [])

  const reset = useCallback(() => { setGone(false); setDx(0) }, [])

  const style: CSSProperties = {
    transform: dx ? `translateX(${dx}px)` : undefined,
    transition: dragging || !motion ? 'none' : `transform ${LEAVE_MS}ms ease-out`,
    touchAction: 'pan-y',
  }
  return {
    /** How far the row is dragged (px, ≤ 0): the action behind it shows while it is not 0. */
    dx,
    /** Past the threshold: letting go now acts. */
    armed,
    /** The action ran (the row has left). */
    gone,
    reset,
    rowProps: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: cancel, onClickCapture, style },
  }
}
