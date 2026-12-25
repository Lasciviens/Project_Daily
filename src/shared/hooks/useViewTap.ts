import { useOptimistic, useTransition } from 'react'

/**
 * A tab that switches a page's view answers the tap at once, and the view follows: drawing a full view (a day's list with
 * its cards) takes a phone up to half a second, and until it was done the tap showed nothing. `shown` is the tab to light,
 * `pick` the tap, `coming` true while the view is being drawn (React does that in slices, so another tap still lands).
 *
 * Only for what a page shows. A value in a form is set plainly: a transition may still be on its way when the next field
 * is written from the form as it was.
 */
export function useViewTap<T>(value: T, onPick: (value: T) => void): { shown: T; coming: boolean; pick: (value: T) => void } {
  const [shown, show] = useOptimistic(value)
  const [coming, start] = useTransition()
  const pick = (next: T) => {
    // The tab already open: what the page does then (back to today) is its own. Not while another is on its way: that
    // tap goes back.
    if (Object.is(next, value) && !coming) { onPick(next); return }
    start(() => { show(next); onPick(next) })
  }
  return { shown, coming, pick }
}
