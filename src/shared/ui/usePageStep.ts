import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { boardStepForWidth, pageStepForWidth, type BoardLayouts, type PageStep } from './pageBoardRules'

// The measuring half of <PageBoard> (THEME.md §6.3): which step an element's
// OWN content width is at, and the step a board hands to its sections.

/** The step PageBoard provides to its sections (1 outside a board). */
export const PageStepContext = createContext<PageStep>(1)

/** The step of the nearest enclosing PageBoard (1 outside one). */
export function useBoardStep(): PageStep {
  return useContext(PageStepContext)
}

function rootFontPx(): number {
  if (typeof window === 'undefined') return 16
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
}

function stepFor(width: number, layouts: BoardLayouts<string> | undefined): PageStep {
  return layouts ? boardStepForWidth(width, layouts, rootFontPx()) : pageStepForWidth(width, rootFontPx())
}

/** Step 1 when it can be no other: an element is never wider than the window, and the window itself is at step 1 (a
 *  phone). Null: it has to be measured. */
function onlyStep(layouts: BoardLayouts<string> | undefined): PageStep | null {
  return typeof window !== 'undefined' && stepFor(window.innerWidth, layouts) === 1 ? 1 : null
}

/**
 * The step for an element's own content width. On a phone it is known before
 * anything is measured (`onlyStep`): the page is drawn once, and React may
 * draw it in slices, so a tap meanwhile is answered. Elsewhere `step` is null
 * until the first measure, which runs before the first paint (layout effect),
 * so the right layout is the first one anybody sees. Given a board's `layouts`, the
 * step that board renders at (`boardStepForWidth`: an `early` step counts).
 */
export function usePageStep<T extends HTMLElement = HTMLDivElement>(layouts?: BoardLayouts<string>) {
  const ref = useRef<T>(null)
  const [step, setStep] = useState<PageStep | null>(() => onlyStep(layouts))
  const layoutsRef = useRef(layouts)
  const widthRef = useRef<number | null>(null)
  // A board whose layouts change (Work's Board | List) is stepped again at the width it has.
  useLayoutEffect(() => {
    layoutsRef.current = layouts
    if (widthRef.current != null) setStep(stepFor(widthRef.current, layouts))
  }, [layouts])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = (width: number) => {
      widthRef.current = width
      setStep(stepFor(width, layoutsRef.current))
    }
    const read = () => {
      const cs = getComputedStyle(el)
      apply(el.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0'))
    }
    // Known without measuring: the observer below brings the width, once the browser has laid the page out anyway.
    if (onlyStep(layoutsRef.current) === null || typeof ResizeObserver === 'undefined') read()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read)
      return () => window.removeEventListener('resize', read)
    }
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width
      if (w != null) apply(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, step }
}
