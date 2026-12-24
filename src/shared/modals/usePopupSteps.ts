import { useEffect, useRef, useState } from 'react'

/** Previous / next in the list a popup was opened from, and where in it the popup stands (1-based). */
export interface PopupNav { position: number; total: number; onPrev?: () => void; onNext?: () => void }

/**
 * A popup that shows one thing after another in the same shell (a title, a game):
 *  - `nav` walks `sequence`, the list it was opened from, in its on-screen order — only on that list's own things, not
 *    on one reached from inside;
 *  - `open` goes to a thing reached from inside ("More like this", a series): Back returns to the one before.
 * Render `<PopupBackSteps count={inner} onBack={onStepBack} />` beside the popup: one history entry per thing opened
 * inside, so the browser's Back (or a mouse's) steps through them in order.
 */
export function usePopupSteps<T>({ first, sequence, same, onClose }: {
  first: T
  sequence: readonly T[]
  same: (a: T, b: T) => boolean
  onClose: () => void
}) {
  const [trail, setTrail] = useState<T[]>([first])
  const current = trail[trail.length - 1]
  const inner = trail.length - 1
  const index = inner === 0 ? sequence.findIndex(s => same(s, current)) : -1
  const prev = index > 0 ? sequence[index - 1] : undefined
  const next = index >= 0 ? sequence[index + 1] : undefined
  const nav: PopupNav | undefined = index >= 0 && sequence.length > 1 ? {
    position: index + 1, total: sequence.length,
    onPrev: prev !== undefined ? () => setTrail([prev]) : undefined,
    onNext: next !== undefined ? () => setTrail([next]) : undefined,
  } : undefined

  const closingAll = useRef(false)
  const fallback = useRef(0)
  useEffect(() => () => window.clearTimeout(fallback.current), [])
  // Closing (X, Esc, backdrop) with things stacked: go back past every step
  // in one jump; the top step's Back then closes the popup, and the history
  // stays balanced (no dead Back entries left behind).
  const close = () => {
    if (inner > 0 && !closingAll.current) {
      closingAll.current = true
      window.history.go(-inner)
      // If that traversal never reaches the top step (a pending own Back
      // swallowed it), close anyway rather than leave the popup half-closed.
      fallback.current = window.setTimeout(onClose, 600)
      return
    }
    onClose()
  }
  const onStepBack = () => {
    if (closingAll.current) onClose()
    else setTrail(t => t.slice(0, -1))
  }
  return {
    current, nav, prev, next,
    /** How many things were opened from inside. */
    inner,
    open: (to: T) => { if (!same(to, current)) setTrail(t => [...t, to]) },
    close,
    /** Back to the thing before; none at the first. */
    onBack: inner > 0 ? () => window.history.back() : undefined,
    onStepBack,
  }
}
