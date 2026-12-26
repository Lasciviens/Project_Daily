// A quick add anywhere (Home's day card, Work's, the search bar's "add …"): the text is read by the one parser
// (quickAdd.ts — "Gym 17:30 1h every Mon"), Enter adds it at once as a new item (keptQuickAdd: the one item save, once
// per tap — without a connection it waits on this device and is sent later), and "Open" takes the text to the item
// screen instead, where its title reads it the same way. One hook, so every quick add saves the same item.
import { useItemCalendarApp } from '../calendar/areas/useItemCalendarApp'
import { useCalendarStore } from '../../app/store'
import { entityModal } from '../../shared/modals'
import { useKeptWrite } from '../../shared/outbox'
import { qk } from '../../shared/query'
import { savedItemOf } from './itemApi'
import { describeSaved, itemWhenText } from './itemRules'
import { itemOfTap, keptQuickAdd, tapOfItem } from './keptQuickAdd'
import { itemFromQuickAdd } from './sheetRules'
import type { EarlierItem } from './earlierItems'
import type { ItemInput } from './itemTypes'
import { useSaveItem } from './useItems'
import type { QuickAddResult } from './quickAdd'
import type { TaskDomain } from '../todo/types'

/** `like`: an earlier item picked while typing (256) — its area, and with `add`'s `shape` what else it brings (earlierItems). */
export function useQuickAdd(domain: TaskDomain, like: EarlierItem | null = null) {
  // The result line names the calendar of the item's area (Work's is Work's).
  const calendarApp = useItemCalendarApp({ domain: like?.domain ?? domain, ...(like?.category ? { category: like.category } : {}) })
  const save = useSaveItem({ calendarApp })
  const kept = useKeptWrite(keptQuickAdd, {
    root: qk.tasks.all,
    success: (answer, v) => (answer ? describeSaved(itemOfTap(v), savedItemOf(answer), calendarApp) : undefined),
    waiting: v => `Added · ${itemWhenText(itemOfTap(v))}`,
    // As every item save: a failure logs its action, never the owner's words.
    logPayload: false,
  })
  const googleConnected = !!useCalendarStore(s => s.accessToken)

  /** Adds the text now, as read (`parse`: null = the words as typed). True once it is stored, or kept to be sent later;
   *  false when there was nothing to add or the save failed (the save's own toast said why). */
  async function add(text: string, parse: QuickAddResult | null, day: string, shape?: (item: ItemInput) => ItemInput): Promise<boolean> {
    // With no Google connection here, a timed item in an area on Apple Calendar still goes there (as Home's).
    const read = itemFromQuickAdd(text, parse, day, googleConnected, calendarApp === 'apple', domain)
    if (!read) return false
    const input = shape ? shape(read) : read
    const tap = tapOfItem(input, googleConnected)
    try {
      if (tap && await kept.mutateAsync(tap) !== null) return true
      // Too long to keep, or a database without 251 (nothing was written): the plain save, never sent twice.
      await save.mutateAsync(input)
      return true
    } catch { return false }
  }

  /** The item screen for a new item with this text in its title — read there as typed, unless "Keep text" was picked. */
  function open(text: string, keepText: boolean, day: string): void {
    const t = text.trim()
    entityModal.open({ kind: 'task', defaults: { domain, date: day, ...(t ? (keepText ? { title: t } : { typed: t }) : {}), ...(like ? { like } : {}) } })
  }

  return { add, open, busy: kept.isPending || save.isPending }
}
