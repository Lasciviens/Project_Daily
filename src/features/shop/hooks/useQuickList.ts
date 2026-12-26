import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { holdTick, releaseTick, useTickedNow, useTickHold } from '../../../shared/hooks/useTickHold'
import { toast } from '../../../app/store'
import { useKeptWrite } from '../../../shared/outbox'
import { keptShopTick, tickedRows } from '../keptShopWrites'
import { quickDue, quickFromWishlist } from '../shopModel'
import { fetchQuickRows, type ShopQuickRow } from '../api/shopApi'
import type { ShopItem } from '../types'

// What only the quick list and Daily's Shopping card need: no part of the Shop page's first download.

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
  const qc = useQueryClient()
  const done = useTickedNow(item.id)
  // The hold ends after the lists have the row open again: ended first, the row would be nowhere for a moment.
  const release = () => { setTimeout(() => releaseTick(item.id)) }
  // Never lost (shared/outbox): ticked in a shop without a connection, it is bought then, not when it is sent.
  const tick = useKeptWrite(keptShopTick, {
    root: qk.shop.items(),
    waiting: v => (onDetails && v.bought ? `Bought · ${v.title}` : undefined),
    onStored: (_row, v) => {
      if (!onDetails || !v.bought) return
      // Taken back meanwhile: nothing to say.
      if (qc.isMutating({ mutationKey: [keptShopTick.name], predicate: m => (m.state.variables as { id: string } | undefined)?.id === v.id }) > 1) return
      toast.doneWith(`Bought · ${v.title}`, { label: 'Add details', onClick: () => onDetails(v.id) }, () => { tick.mutate({ ...v, bought: false }); release() })
    },
    onRefused: v => { if (v.bought) release() },
  })
  const onToggle = () => {
    const v = { id: item.id, title: item.title, bought: !done }
    if (v.bought) { tickedRows.set(item.id, item); holdTick(item.id) }
    tick.mutate(v)
    if (!v.bought) release()
  }
  return { checked: done, justDone: done, saving: tick.isPending, onToggle }
}
