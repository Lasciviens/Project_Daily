import { useEffect } from 'react'
import { dialogIsOpen, isTypingTarget } from './shortcutKeys'

/** "r" picks a random one of the open list, as the page's own button does — never while typing, in a popup or with a modifier. */
export function useRandomKey(onRandom: (() => void) | undefined): void {
  useEffect(() => {
    if (!onRandom) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'r' || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || dialogIsOpen(e.target)) return
      e.preventDefault()
      onRandom()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onRandom])
}
