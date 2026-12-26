import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../shared/query'
import { mapRowsInCache } from '../../shared/query/cachePatch'
import { fieldsOf, isUuid, sentLate, type KeptWrite } from '../../shared/outbox'
import { CHANGED_SINCE, DELETED_SINCE } from '../../shared/outbox/rules'
import { deletedSince } from '../../shared/utils/deletedRows'
import { createShopItem, fetchShopState, updateShopItem, type ShopQuickRow } from './api/shopApi'
import { quickAddInput } from './shopModel'
import type { ShopItem, UpdateShopItemInput } from './types'

// The quick list's two taps that are never lost (shared/outbox): a thing ticked off and a thing added.

/** The before-trigger's day rules, mirrored so a row lands in the right place before the server answers. */
export function applyShopPatch(r: ShopItem, patch: UpdateShopItemInput, now: string): ShopItem {
  const next = { ...r, ...patch } as ShopItem
  if (patch.status === 'bought' && r.status !== 'bought') next.bought_at = patch.bought_at ?? now
  else if (patch.status && patch.status !== 'bought') { next.bought_at = null; next.disposal = null }
  return next
}

/** Rows ticked here, as they were when tapped: one taken back stands in Daily's narrow list again, which holds only rows to buy. */
export const tickedRows = new Map<string, ShopQuickRow>()

/** Its title is for the words only. */
export const keptShopTick: KeptWrite<{ id: string; bought: boolean; title: string }, ShopItem> = {
  name: 'shop_tick',
  read: raw => {
    const v = fieldsOf(raw, ['id', 'bought', 'title'])
    return v && isUuid(v.id) && typeof v.bought === 'boolean' && typeof v.title === 'string' ? { id: v.id, bought: v.bought, title: v.title.slice(0, 300) } : null
  },
  label: v => v.title,
  show: (qc, { id, bought }, tap) => {
    const row = bought ? undefined : tickedRows.get(id)
    if (row) qc.setQueryData<ShopQuickRow[]>(qk.shop.quick(), rows => (rows && !rows.some(r => r.id === id) ? [...rows, row] : rows))
    mapRowsInCache<ShopItem>(qc, qk.shop.items(), new Set([id]), r => applyShopPatch(r, { status: bought ? 'bought' : 'wishlist' }, tap.at))
  },
  // Sent later, it was bought at the moment of the tap. One whose first try may be stored never undoes a later change (as keptToggle).
  send: async ({ id, bought }, tap) => {
    if (tap.tried) {
      const now = await fetchShopState(id)
      if (now && (now.status === 'bought') !== bought && Date.parse(now.updated_at) > Date.parse(tap.at)) throw new Error(CHANGED_SINCE)
    }
    return updateShopItem(id, bought ? { status: 'bought', ...(sentLate(tap) ? { bought_at: tap.at } : {}) } : { status: 'wishlist' })
  },
  invalidates: [qk.shop.items()],
}

const MAX_TEXT = 300

function showAdded(qc: QueryClient, row: ShopItem): void {
  for (const key of [qk.shop.items(), qk.shop.quick()]) {
    qc.setQueryData<ShopItem[]>(key, rows => (rows && !rows.some(r => r.id === row.id) ? [...rows, row] : rows))
  }
}

/** A thing typed into the quick list. The row carries the tap's id from the start, so it can be ticked before it is stored. */
export const keptQuickAdd: KeptWrite<{ title: string; store: string; noRush: boolean }, ShopItem> = {
  name: 'shop_quick_add',
  alone: true,
  read: raw => {
    const v = fieldsOf(raw, ['title', 'store', 'noRush'])
    if (!v || typeof v.title !== 'string' || !v.title.trim() || typeof v.store !== 'string' || typeof v.noRush !== 'boolean') return null
    return { title: v.title.slice(0, MAX_TEXT), store: v.store.slice(0, MAX_TEXT), noRush: v.noRush }
  },
  label: v => v.title.trim(),
  show: (qc, v, tap) => showAdded(qc, {
    user_id: '', category_id: null, notes: null, price: null, price_source: null, url: null, priority: 'medium', region: null, planned_date: null,
    ...quickAddInput(v), id: tap.id, status: 'wishlist', source_type: 'manual', created_at: tap.at, updated_at: tap.at,
  } as ShopItem),
  send: async (v, tap) => {
    if (tap.tried && await deletedSince('shop_items', [tap.id])) throw new Error(DELETED_SINCE)
    return createShopItem(quickAddInput(v), { id: tap.id, user_id: tap.userId, ...(sentLate(tap) ? { created_at: tap.at } : {}) })
  },
  invalidates: [qk.shop.items()],
}
