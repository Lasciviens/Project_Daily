/**
 * The address of a page on another of its tabs, for a page whose link can also name a day (Personal, Food): `tab` in `key`,
 * null for the page's first one, so its plain address stays plain (app/startReadsRules.ts starts its reads by it). A linked
 * day stays only while it is still the day `shown` and another than today; a picked day is never written. `gone`: what a link
 * asked of the tab left behind (Food's `food`). Pure (scripts/verify-open-tab.cjs).
 */
export function tabAddress(now: URLSearchParams, key: string, tab: string | null, shown: string, today: string, gone?: string): URLSearchParams {
  const next = new URLSearchParams(now)
  if (tab) next.set(key, tab); else next.delete(key)
  if (shown === today || next.get('date') !== shown) next.delete('date')
  if (gone) next.delete(gone)
  return next
}
