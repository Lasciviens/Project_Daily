import { useState } from 'react'

/** True from the first render `on` is true, and from then on. */
export function useLatch(on: boolean): boolean {
  const [latched, setLatched] = useState(on)
  if (on && !latched) setLatched(true)
  return latched || on
}
