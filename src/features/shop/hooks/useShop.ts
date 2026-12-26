import { useRef, useState } from 'react'
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { confirmDelete } from '../../../shared/modals'
import { deleteScope } from '../shopModel'
import { qk, STALE } from '../../../shared/query'
import { mapRowsInCache, removeRowsFromCache, snapshotCache } from '../../../shared/query/cachePatch'
import {
  fetchShopCategories, createShopCategory,
  fetchShopItems, createShopItem, updateShopItem, deleteShopItems, restoreShopItems,
  type ShopQuickRow, type ShopSnapshot,
} from '../api/shopApi'
import type { CreateShopCategoryInput, CreateShopItemInput, ShopItem, UpdateShopItemInput } from '../types'

/**
 * Shop's own rows (not the grocery prices: refetching those is a Kassalapp call). The Needs-a-look states and the
 * resale rows (192: ad notes, quotes, listings; the value history sits under items) go with them: a deleted thing
 * takes its own and Delete's Undo puts them back, and a sale closes its listing.
 */
export const SHOP_ROWS = [qk.shop.items(), qk.shop.links(), qk.shop.costs(), qk.shop.watches(), qk.shop.signals(), qk.shop.resale()] as const

export function useShopCategories() {
  return useQuery({
    queryKey:  qk.shop.categories(),
    queryFn:   fetchShopCategories,
    staleTime: STALE.default,
  })
}

// Silent on success: the item form creates categories as steps of one save
// and reports the whole save once.
export function useCreateShopCategory() {
  return useMutationWithFeedback({
    action:      'create_shop_category',
    silent:      'a step of the item form, which reports the save',
    mutationFn:  (input: CreateShopCategoryInput) => createShopCategory(input),
    invalidates: [qk.shop.categories()],
  })
}

const itemsQuery = {
  queryKey:  qk.shop.items(),
  queryFn:   fetchShopItems,
  staleTime: STALE.short,
}

/** Every shop row. `enabled: false` reads nothing (the month calendar's money line while hidden). */
export function useShopItems({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...itemsQuery, enabled })
}

/** One row from the shared items query (the `shop-item` popup loads by id). */
export function useShopItem(id: string) {
  return useQuery({ ...itemsQuery, select: (rows: ShopItem[]) => rows.find(r => r.id === id) ?? null })
}

/**
 * A new row, with its toast naming it and an Undo that deletes that row through the shop delete, as the quick list's
 * one-tap add does ("Camera added to your things · Undo"; toasts with Undo never merge, so a receipt's lines each keep
 * theirs). `quiet`: the caller reports it itself (an accessory's "Add another", a receipt's other lines).
 * `note`: what else the save made ("new category Photography › Cameras").
 */
export function useCreateShopItem() {
  const qc = useQueryClient()
  const undo = useMutationWithFeedback({
    action:         'undo_create_shop_item',
    successMessage: (_d: unknown, row: ShopItem) => `${row.title} removed`,
    mutationFn:     async (row: ShopItem) => { await deleteShopItems([row.id]) },
    onSuccess:      (_d, row) => removeRowsFromCache(qc, qk.shop.items(), new Set([row.id])),
    invalidates:    SHOP_ROWS,
  })
  return useMutationWithFeedback({
    action:      'create_shop_item',
    silent:      'its toast with Undo reports it (or the caller does, with `quiet`)',
    mutationFn:  ({ input }: { input: CreateShopItemInput; quiet?: boolean; note?: string }) => createShopItem(input),
    onSuccess:   (row: ShopItem, { input, quiet, note }) => {
      if (quiet) return
      const where = input.status === 'bought' ? 'added to your things'
        : input.option_for ? 'added as a model'
        : input.list === 'quick' ? 'added to the quick list' : 'added to the wishlist'
      toast.undo(`${row.title} ${where}${note ? ` · ${note}` : ''}`, () => undo.mutate(row))
    },
    invalidates: [qk.shop.items()],
  })
}

/**
 * A quick-list row added in one tap, named, with Undo: "Milk added to the
 * quick list · Undo". The stored row goes into the cached list as soon as the
 * database answers, so a suggestion leaves at once; Undo takes that fresh row
 * off again (the shop delete — a row made a moment ago has nothing hanging on
 * it) and says so. A double tap adds it once: taps with the same `key` (the
 * suggestion's row, a scanned EAN) while its row is saving are ignored — a
 * ref, since both taps can land before React draws the first one's state.
 * `add` answers whether it added the row.
 */
function useQuickAddWithUndo(action: string) {
  const qc = useQueryClient()
  const undo = useMutationWithFeedback({
    action:         `undo_${action}`,
    successMessage: (_d: unknown, row: ShopItem) => `${row.title} removed from the quick list`,
    mutationFn:     async (row: ShopItem) => { await deleteShopItems([row.id]) },
    onSuccess:      (_d, row) => removeRowsFromCache(qc, qk.shop.items(), new Set([row.id])),
    invalidates:    SHOP_ROWS,
  })
  const add = useMutationWithFeedback({
    action,
    silent:      'its toast with Undo reports it',
    mutationFn:  (input: CreateShopItemInput) => createShopItem(input),
    onSuccess:   (row: ShopItem) => {
      qc.setQueryData<ShopItem[]>(qk.shop.items(), rows => (rows && !rows.some(r => r.id === row.id) ? [...rows, row] : rows))
      toast.undo(`${row.title} added to the quick list`, () => undo.mutate(row))
    },
    invalidates: [qk.shop.items()],
  })
  const saving = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const settle = () => setBusy(new Set(saving.current))
  return {
    add: async (key: string, input: CreateShopItemInput): Promise<boolean> => {
      if (saving.current.has(key)) return false
      saving.current.add(key)
      settle()
      // A failure has its own toast (useMutationWithFeedback); the tap is taken again either way.
      try { await add.mutateAsync(input); return true } catch { return false } finally { saving.current.delete(key); settle() }
    },
    isSaving: (key: string) => busy.has(key),
  }
}

/** Buy again and Bought before: a fresh row from an earlier purchase (`buyAgainInput`), keyed by that purchase. */
export const useAddAgain = () => useQuickAddWithUndo('shop_buy_again')

/** A scanned product, keyed by its EAN: named in its toast, with Undo (cleanup, 11.11.2026). */
export const useScanAdd = () => useQuickAddWithUndo('shop_scan_add')

/** `row`: the row as it was before an earlier write, for an Undo that brings it back onto Daily's list. */
type UpdateVars = { id: string; patch: UpdateShopItemInput; quiet?: boolean; row?: ShopQuickRow }

/** The before-trigger's day rules, mirrored so a row lands in the right place before the server answers. */
function applyPatch(r: ShopItem, patch: UpdateShopItemInput, now: string): ShopItem {
  const next = { ...r, ...patch } as ShopItem
  if (patch.status === 'bought' && r.status !== 'bought') next.bought_at = patch.bought_at ?? now
  else if (patch.status && patch.status !== 'bought') { next.bought_at = null; next.disposal = null }
  return next
}

/** Rows with a write on their way, each as the database has it in every cached list; and the write its next one waits for. */
interface Writing { n: number; stored: readonly (readonly [QueryKey, ShopItem | undefined])[]; last: Promise<unknown> }
const writing = new Map<string, Writing>()

/** A failed write puts back its own row alone: other rows' ticks stay. */
function putBack(qc: QueryClient, id: string, stored: Writing['stored']) {
  for (const [key, row] of stored) {
    qc.setQueryData<ShopItem[]>(key, rows => rows && (row ? rows.map(r => (r.id === id ? row : r)) : rows.filter(r => r.id !== id)))
  }
}

const UPDATE = 'update_shop_item'

/**
 * Optimistic: a tick on the quick list or a status flip shows at once — in
 * every cached list of shop rows, the page's and Daily's — and rolls back on
 * failure. One row's writes go out in the order they were tapped (ticked, then
 * taken back), and the last one decides what the row shows; rows ticked one
 * after another don't wait, and are read again once the last is stored. A
 * status flip toasts unless `quiet` (ticking off groceries one by one would
 * bury the screen in toasts); field edits never do. `reopened`: the lists have
 * the row open again — taken back, or its write failed (useShopTick).
 */
export function useUpdateShopItem(reopened?: () => void) {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action:      UPDATE,
    mutationKey: [UPDATE],
    successMessage: (saved: { title: string }, { patch, quiet }: UpdateVars) =>
      quiet ? undefined
        : patch.status === 'bought' ? `${saved.title} bought`
        : patch.status === 'wishlist' ? `${saved.title} put back`
        : patch.status === 'dropped' ? `${saved.title} dropped`
        : patch.list === 'quick' ? `${saved.title} moved to the quick list`
        : patch.list === 'wishlist' ? `${saved.title} moved to the wishlist`
        : patch.chain_name !== undefined ? (patch.chain_name ? 'Chain named' : 'Name removed')
        : undefined,
    onMutate: async ({ id, patch, row }: UpdateVars) => {
      await qc.cancelQueries({ queryKey: qk.shop.items() })
      const w = writing.get(id) ?? {
        n: 0, last: Promise.resolve(),
        stored: snapshotCache(qc, qk.shop.items()).flatMap(([key, rows]) => (Array.isArray(rows) ? [[key, (rows as ShopItem[]).find(r => r.id === id)] as const] : [])),
      }
      writing.set(id, w)
      w.n++
      // Daily's narrow read holds only rows to buy: a row an earlier write bought (and its refresh took out) comes back with it.
      if (row) qc.setQueryData<ShopQuickRow[]>(qk.shop.quick(), rows => (rows && !rows.some(r => r.id === id) ? [...rows, row] : rows))
      const now = new Date().toISOString()
      mapRowsInCache<ShopItem>(qc, qk.shop.items(), new Set([id]), r => applyPatch(r, patch, now))
      if (patch.status === 'wishlist') reopened?.()
      return w
    },
    mutationFn:  ({ id, patch }: UpdateVars) => {
      const w = writing.get(id)!
      const write = w.last.then(() => updateShopItem(id, patch))
      w.last = write.catch(() => undefined)
      return write
    },
    onSuccess: (saved, _v, w) => { w.stored = w.stored.map(([key, row]) => [key, row && { ...row, ...saved }] as const) },
    onError: (_e, { id }, w) => {
      if (!w || w.n > 1) return
      putBack(qc, id, w.stored)
      reopened?.()
    },
    onSettled: (_d, _e, { id }, w) => { if (w && --w.n === 0) writing.delete(id) },
    invalidates: () => (qc.isMutating({ mutationKey: [UPDATE] }) > 1 ? [] : [qk.shop.items()]),
  })
}

/**
 * Bought in one tap: today, the row's own price, store and currency (the rate
 * is the database's). The toast offers Undo, and Add details when there is a
 * record to open (inside the record itself there is nothing more to open) —
 * or, with `thenDetails` (a wish: Just bought), opens them right away. A tick
 * taken back meanwhile (useShopTick) says nothing.
 */
export function useBuyNow(onDetails?: (id: string) => void, { thenDetails = false }: { thenDetails?: boolean } = {}) {
  const update = useUpdateShopItem()
  return (item: ShopQuickRow) => buyNow(update, item, onDetails, thenDetails)
}

export function buyNow(update: ReturnType<typeof useUpdateShopItem>, item: ShopQuickRow, onDetails?: (id: string) => void, thenDetails = false) {
  const open = onDetails && thenDetails ? { onSuccess: () => onDetails(item.id) } : undefined
  void update.mutateAsync({ id: item.id, patch: { status: 'bought' }, quiet: true }, open).then(() => {
    if (writing.has(item.id)) return
    const undo = () => update.mutate({ id: item.id, patch: { status: 'wishlist' }, quiet: true, row: item })
    if (onDetails && !thenDetails) toast.doneWith(`Bought · ${item.title}`, { label: 'Add details', onClick: () => onDetails(item.id) }, undo)
    else toast.undo(`Bought · ${item.title}`, undo)
  }, () => undefined)
}

/**
 * THE shop delete: asks ("Its 2 accessories go too."), deletes the row and
 * the accessories bought for it (deleteScope), "Kindle deleted · Undo" — Undo
 * puts them back with their links, costs, accessories and price history
 * (shop_restore_items, migration 187: the rows first, then their parents and
 * links, which the shop rules need).
 */
export function useDeleteShopItems() {
  const qc = useQueryClient()
  const items = useShopItems().data ?? []
  const remove = useMutationWithFeedback({
    action:     'delete_shop_items',
    silent:     'the delete flow reports the result',
    mutationFn: (ids: string[]) => deleteShopItems(ids),
    // The rows leave every list with the delete's own answer.
    onSuccess:  (_d, ids) => removeRowsFromCache(qc, qk.shop.items(), new Set(ids)),
    invalidates: SHOP_ROWS,
  })
  const restore = useMutationWithFeedback({
    action:     'restore_shop_items',
    silent:     'the delete flow reports the result',
    mutationFn: async (snapshot: ShopSnapshot) => { await restoreShopItems(snapshot) },
    invalidates: SHOP_ROWS,
  })
  function run(item: ShopItem): Promise<'deleted' | 'kept' | 'gone' | 'failed'> {
    const ids = deleteScope(items, item)
    const more = ids.length - 1
    return confirmDelete<ShopSnapshot>({
      title: `Delete “${item.title}”?`,
      message: more > 0 ? `Its ${more} accessor${more === 1 ? 'y goes' : 'ies go'} too.` : undefined,
      remove: () => remove.mutateAsync(ids),
      isEmpty: snapshot => snapshot.items.length === 0,
      restore: snapshot => restore.mutateAsync(snapshot),
      done: `${item.title} deleted`,
    })
  }
  return { run, busy: remove.isPending || restore.isPending }
}
