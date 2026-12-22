import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchGroceryPrices, lookUpGroceryEan, searchGroceries } from '../api/groceryApi'
import { scanEan, type GroceryHit } from '../groceryModel'
import { pickedUpOn, quickOpen } from '../shopModel'
import type { ShopItem } from '../types'

// Grocery prices for the quick list (Kassalapp through `food-search`), and a
// barcode's grocery for the add sheet's autofill. Only lazy parts use these
// (the quick list, the errand sheet, the add sheet), so they never join the
// Shop page's first download.

/** Kassalapp's search takes at least 3 characters (its spec's `minLength: 3`; shorter is a 422). */
export const SEARCH_MIN_CHARS = 3

/** Products for a quick-list row (Kassalapp), while typing — from `SEARCH_MIN_CHARS`. */
export function useGrocerySearch(query: string) {
  const q = query.trim()
  return useQuery({
    queryKey: qk.shop.grocerySearch(q.toLowerCase()),
    queryFn: () => searchGroceries(q),
    enabled: q.length >= SEARCH_MIN_CHARS,
    staleTime: STALE.hour,
    retry: false,
  })
}

/**
 * Today's price of every matched product at each chain, and its last 90 days (one bulk call). `reader` is a screen
 * that only shows what the list asked for (a row's sheet): it never asks a failed read again by opening.
 */
export function useGroceryPrices(eans: readonly string[], { reader = false }: { reader?: boolean } = {}) {
  const key = [...new Set(eans)].filter(Boolean).sort().join(',')
  return useQuery({
    queryKey: qk.shop.grocery(key),
    queryFn: () => fetchGroceryPrices(key.split(',')),
    enabled: key.length > 0,
    staleTime: STALE.hour,
    retry: false,
    ...(reader ? { retryOnMount: false } : {}),
  })
}

/** The products the quick list prices: every open row's, and the rows picked up on `today` (ticking milk off in the shop asks for no new call). */
export function quickPriceEans(items: readonly ShopItem[], today: string): string[] {
  return [...quickOpen(items), ...pickedUpOn(items, today)].map(i => i.ean).filter((e): e is string => !!e)
}

/**
 * The quick list's one bulk price read, for the list and for a row's own sheet: the same rows give the same cache
 * entry, so opening a row asks Kassalapp nothing the list has not asked already (and the other way round).
 */
export function useQuickPrices(items: readonly ShopItem[], today: string, opts?: { reader?: boolean }) {
  const eans = useMemo(() => quickPriceEans(items, today), [items, today])
  return useGroceryPrices(eans, opts)
}

/**
 * Looks a scanned barcode up by its EAN (Kassalapp's `/products/ean/{ean}`
 * through `food-search`'s `grocery_ean`; its search matches names only, so a
 * code as search words found nothing). The product, or null for a code that
 * isn't an EAN (8–14 digits — never sent) or one Kassalapp doesn't know. A
 * code scanned twice in an hour costs one call; a failed lookup is asked again.
 */
export function useScanLookup(): (code: string) => Promise<GroceryHit | null> {
  const qc = useQueryClient()
  return useCallback((code: string) => {
    const ean = scanEan(code)
    if (!ean) return Promise.resolve(null)
    return qc.fetchQuery({
      queryKey: qk.shop.groceryEan(ean),
      queryFn: () => lookUpGroceryEan(ean),
      staleTime: STALE.hour,
      retry: false,
    })
  }, [qc])
}

/**
 * The grocery a scanned barcode is, for the add sheet's autofill: the same `grocery_ean` lookup and cache entry as
 * the quick list's scan (`useScanLookup`), null when Kassalapp doesn't know it; off while `ean` is null or no EAN.
 */
export function useGroceryByEan(code: string | null) {
  const ean = code ? scanEan(code) : null
  return useQuery({
    queryKey: qk.shop.groceryEan(ean ?? ''),
    queryFn: () => lookUpGroceryEan(ean as string),
    enabled: !!ean,
    staleTime: STALE.hour,
    retry: false,
  })
}
