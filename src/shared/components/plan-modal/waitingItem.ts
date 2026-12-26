import { itemOfTap, tapOfItem, type QuickAddTap } from '../../../features/items/keptQuickAdd'
import type { ItemInput } from '../../../features/items/itemTypes'
import { buildInitialForm, inputFromForm, type PlanForm } from './planForm'

// An item added without a connection and not sent yet, on the item screen: what a quick add can hold is what can change
// there; the rest (notes, a place, a priority, a list …) needs a stored item.

/** The waiting item as the screen opens it. */
export const itemOfWaiting = (tap: QuickAddTap): ItemInput => ({ ...itemOfTap(tap), timeZone: tap.zone })

const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)
/** Two saves that say the same, whatever they leave empty. */
function same(a: object, b: object): boolean {
  const text = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => !blank(v)).sort(([x], [y]) => (x < y ? -1 : 1)))
  return text(a) === text(b)
}

/** The form as a waiting quick add, or null when it holds more than one can keep: read back, the tap must say the same. */
export function tapOfForm(f: PlanForm, was: QuickAddTap, today: string, googleConnected: boolean): QuickAddTap | null {
  if (f.pendingTitle) return null
  // Without a connection Google may look signed out: the item keeps the choice it was typed with.
  const google = googleConnected || was.googleConnected
  const ctx = { today, googleConnected: google || was.google !== 'none' }
  const asked = inputFromForm(f, ctx) as ItemInput
  const tap = tapOfItem(asked, google)
  if (!tap) return null
  const back = buildInitialForm({ mode: 'task', item: itemOfWaiting(tap), today, nextTime: '' })
  return back.googleListTitle === f.googleListTitle && same(inputFromForm(back, ctx), asked) ? tap : null
}
