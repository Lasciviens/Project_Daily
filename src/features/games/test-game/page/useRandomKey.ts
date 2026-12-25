import { useEffect } from 'react'
import { dialogIsOpen, isTypingTarget } from '../components/tgKeys'

/** "r" picks a random game of the open list, as ⋯ → Random does — never while typing, in a popup or with a modifier. */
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
