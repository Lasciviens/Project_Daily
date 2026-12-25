import { useEffect, useRef, useState } from 'react'
import { askNow } from '../net/renewal'

/** "Try again" for the sign-in's renewal: asks at once, and is busy for a moment, so the tap is seen also when nothing changes. */
export function useAskAgain(): [asking: boolean, askAgain: () => void] {
  const [asking, setAsking] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const askAgain = () => {
    askNow()
    setAsking(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setAsking(false), 1500)
  }
  return [asking, askAgain]
}
