import { useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { useTestGameStore } from '../testGameStore'

/** How a game was reached: an arrow key walking the selection, a click, or Enter / Space on a card — a click with no click count. */
export type PickGesture = 'pointer' | 'keyboard' | 'arrow' | null
const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])
/** Menus and lists open in a portal, but their keys still bubble to the page in React: those are not the page's. */
const POPUP = '[role="dialog"], [role="menu"], [role="listbox"]'

/**
 * Every game list reports a pick through the same `onSelect(id)`, which can't tell a click from a key. These handlers
 * run just before the list's own and note the gesture in `pickRef` for the page's onSelect to read. Escape on the page
 * closes the open details beside it.
 */
export function usePickGesture() {
  const pickRef = useRef<PickGesture>(null)
  const gestures = useMemo(() => ({
    onKeyDownCapture: (e: KeyboardEvent) => { pickRef.current = ARROW_KEYS.has(e.key) ? 'arrow' : null },
    onClickCapture: (e: MouseEvent) => { pickRef.current = e.detail === 0 ? 'keyboard' : 'pointer' },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !useTestGameStore.getState().detailOpen || (e.target as Element).closest(POPUP)) return
      e.preventDefault()
      useTestGameStore.getState().closeDetail()
    },
  }), [])
  return { pickRef, gestures }
}
