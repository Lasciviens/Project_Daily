import { createContext, useCallback, useContext, useEffect, useState } from 'react'

/** Rows typed inside a popup and not added yet (an extra cost, a noted ad, a quote, a new price, a link): the popup's guard counts them. */
export const UnsavedRows = createContext<(change: 1 | -1) => void>(() => {})

/** The popup's side: `unsaved`, and `hold` for `<UnsavedRows.Provider value={hold}>`. */
export function useUnsavedRows(): { unsaved: boolean; hold: (change: 1 | -1) => void } {
  const [n, setN] = useState(0)
  const hold = useCallback((change: 1 | -1) => setN(x => x + change), [])
  return { unsaved: n > 0, hold }
}

/** The row's side: counted while something is typed in it. */
export function useHoldUnsaved(dirty: boolean): void {
  const hold = useContext(UnsavedRows)
  useEffect(() => {
    if (!dirty) return
    hold(1)
    return () => hold(-1)
  }, [dirty, hold])
}
