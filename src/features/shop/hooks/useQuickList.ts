import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { holdTick, releaseTick, useTickedNow, useTickHold } from '../../../shared/hooks/useTickHold'
import { quickDue, quickFromWishlist } from '../shopModel'
import { fetchQuickRows, type ShopQuickRow } from '../api/shopApi'
import { buyNow, useUpdateShopItem } from './useShop'
import type { ShopItem } from '../types'

// What only the quick list and Daily's Shopping card need: no part of the Shop page's first download.

/** Rows ticked here, as they were when tapped. */
const tickedRows = new Map<string, ShopQuickRow>()

/**
 * For placing only: rows ticked a moment ago (`held`, useTickHold) stand where they were, open — also once a read no
 * longer has them. Counts use the real rows.
 */
export function inOldPlace<T extends ShopQuickRow>(rows: readonly T[], held: ReadonlySet<string>): readonly T[] {
  const back = [...held].filter(id => tickedRows.has(id))
  if (back.length === 0) return rows
  const here = new Set(rows.map(r => r.id))
  return [
    ...rows.map(r => (held.has(r.id) ? { ...r, ...tickedRows.get(r.id) } : r)),
    ...back.filter(id => !here.has(id)).map(id => tickedRows.get(id) as T),
  ]
}

/**
 * Daily's Shopping card: what the quick list asks to pick up on `date` — its
 * rows (not No rush), then wishlist errands and deals due at their store —
 * by the Shop page's own rules over a narrow read, never every shop row.
 * While it loads, the Shop page's whole list stands in when it is already
 * here (the same rules pick the same rows from it). A row ticked a moment
 * ago keeps its place (useShopTick), also once the read no longer has it.
 */
export function useQuickToPickUp(date: string) {
  const qc = useQueryClient()
  const held = useTickHold()
  const pickUp = useCallback((rows: ShopQuickRow[]): ShopQuickRow[] => {
    // The rules read only QUICK_ROW_COLUMNS (scripts/verify-shop-api.cjs), so the narrow rows go through as they are.
    const all = inOldPlace(rows, held) as ShopItem[]
    return [...quickDue(all), ...quickFromWishlist(all, date)]
  }, [date, held])
  return useQuery({
    queryKey:        qk.shop.quick(),
    queryFn:         fetchQuickRows,
    staleTime:       STALE.short,
    select:          pickUp,
    placeholderData: () => qc.getQueryData<ShopItem[]>(qk.shop.items()),
  })
}

/**
 * A row's tick on the quick list and on Daily's card: ticked, it waits where it
 * is for a moment (useTickHold), and a tap meanwhile takes it back. With
 * `onDetails` it is bought (a wish, Daily's card: the toast with Add details +
 * Undo); without, it is picked up quietly.
 */
export function useShopTick(item: ShopQuickRow, onDetails?: (id: string) => void) {
  // The hold ends after the lists have the row open again: ended first, the row would be nowhere for a moment.
  const update = useUpdateShopItem(() => setTimeout(() => releaseTick(item.id)))
  const done = useTickedNow(item.id)
  const onToggle = () => {
    if (done) { update.mutate({ id: item.id, patch: { status: 'wishlist' }, quiet: true, row: item }); return }
    tickedRows.set(item.id, item)
    holdTick(item.id)
    if (onDetails) buyNow(update, item, onDetails)
    else update.mutate({ id: item.id, patch: { status: 'bought' }, quiet: true })
  }
  return { checked: done, justDone: done, saving: update.isPending, onToggle }
}
