import { useCallback, type RefCallback } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { whenSettled } from '../utils/whenIdle'

// The thin door to listMotionEngine.ts, which every list shares and no page needs to draw itself: it loads at the first
// quiet moment. Until then, offline without it, or under Reduce Motion, a list changes as it always did.
type Engine = typeof import('../ui/listMotionEngine')
let engine: Promise<Engine> | null = null

function load(qc: QueryClient): Promise<Engine> {
  engine ??= new Promise<void>(quiet => { whenSettled(qc, quiet) }).then(() => import('../ui/listMotionEngine'))
  return engine
}

/**
 * Rows of this list leave and arrive instead of cutting in and out (THEME §7): `<ul ref={useListMotion()}>` on the element
 * whose direct children are the rows. A list that shows another day, tab or filter in the same element names it
 * (`data-list-scope={day}`): switching is not a row leaving. For groups of rows, a group that empties leaves the same way
 * when the element around the groups has it too.
 */
export function useListMotion<T extends HTMLElement>(): RefCallback<T> {
  const qc = useQueryClient()
  return useCallback((list: T | null) => {
    if (!list) return
    let stop: (() => void) | undefined
    let gone = false
    load(qc).then(m => { if (!gone) stop = m.watchList(list) }, () => { engine = null })
    return () => { gone = true; stop?.() }
  }, [qc])
}
